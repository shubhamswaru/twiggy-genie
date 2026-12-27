import type {Cart,Dish,Event,Line,Option,Plan,State} from './types';
import {planTurn} from './planner';
type Call = <T>(name:string,args?:Record<string,unknown>)=>Promise<T>;
const normalized=(s:string)=>s.toLowerCase().trim().replace(/s$/,'');
function matches(name:string,id:string,query?:string) {
  if(!query) return true;
  return id.toLowerCase()===query.toLowerCase() || name.toLowerCase().includes(query.toLowerCase());
}
function pick(options:Option[],reply:string) {
  const text=reply.toLowerCase().replace(/^(the |option )/,'').replace(/ one$/,'').trim();
  const words=['first','second','third','fourth','fifth'];
  const index=/^[1-5]$/.test(text)?Number(text)-1:words.indexOf(text);
  return options[index] || options.find(o=>o.id.toLowerCase()===text || o.label.toLowerCase()===text);
}

export async function runTurn(message:string,previous:State,call:Call,emit:(event:Event)=>void,budget:number):Promise<State> {
  const state:State={lastOrder:previous.lastOrder};
  const say=(text:string)=>emit({type:'text',text});
  const invoke:Call=(name,args)=>{ emit({type:'tool',name}); return call(name,args); };
  let cart=await invoke<Cart>('view_cart');
  emit({type:'cart',cart});
  async function preview(priorId?:string) {
    if(!cart.items.length) {say('Your cart is empty.'); return;}
    const result=await invoke<Cart & {confirmationId:string;expiresAt:string;requiresExtraConfirmation:boolean}>('preview_order',priorId?{confirmationId:priorId}:{});
    state.pending={id:result.confirmationId,expires:result.expiresAt,extra:result.requiresExtraConfirmation};
    emit({type:'cart',cart:{id:result.id,items:result.items,total:result.total}});
    say('Order preview\n'+result.items.map(i=>i.quantity+' × '+i.name+' · ₹'+i.subtotal).join('\n')+
      '\nTotal ₹'+result.total+(result.requiresExtraConfirmation?
        '. This exceeds ₹2,000. Reply “yes” to review the extra confirmation.':
        priorId?'. Extra confirmation: reply “yes” again to place this order.':'. Reply “yes” to place this order.'));
  }
  const reply=message.trim();
  if(/^yes[.!]?$/i.test(reply)) {
    if(!previous.pending || Date.parse(previous.pending.expires)<=Date.now()) {
      say('There is no current approval. '); await preview(); return state;
    }
    if(previous.pending.extra) {await preview(previous.pending.id);return state;}
    try {
      const order=await invoke<{id:string;total:number;status:string}>('place_order',{confirmationId:previous.pending.id});
      state.lastOrder=order.id;
      say('Order placed for ₹'+order.total+'. Order ID: '+order.id+'.');
    } catch {
      say('I couldn’t confirm placement. Check your current cart before trying again.');
    }
    cart=await invoke<Cart>('view_cart'); emit({type:'cart',cart}); return state;
  }
  if(/^no(?: thanks)?[.!]?$/i.test(reply)) {say('Okay. Your cart is saved.');return state;}
  const selection=previous.choice && pick(previous.choice.options,reply);
  const plan=selection && previous.choice ? {...previous.choice.plan,[previous.choice.field]:selection.id} :
    await planTurn(reply,JSON.stringify({cart:cart.items,previousQuestion:previous.question,previousRequest:previous.request,
      choices:previous.choice?.options,lastOrder:previous.lastOrder}),process.env.GENIE_EVAL_USAGE === '1' ? emit : undefined);
  const statedBudget=/\b(under|below|up to|at most|budget(?: of)?)\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)/i.exec(reply);
  if(statedBudget) {
    const amount=Number(statedBudget[2].replaceAll(',',''));
    const inclusive=/^(under|below)$/i.test(statedBudget[1])?Math.round(amount*100-1)/100:amount;
    plan.maxPrice=Math.min(plan.maxPrice ?? Infinity,inclusive);
  }
  if(/\bjain\b/i.test(reply)) plan.diet='jain';
  else if(/\b(?:vegetarian|veg)\b/i.test(reply) && !/\bnon[- ]?veg/i.test(reply)) plan.diet='veg';
  else if(/\beggetarian\b/i.test(reply)) plan.diet='eggetarian';
  const exclusions=Array.from(reply.matchAll(/\b(?:no|without|allergic to|avoid)\s+(peanuts?|groundnuts?|tree[ _-]nuts?|nuts?|dairy|milk|shellfish|gluten|eggs?|soy)\b/gi),m=>m[1]);
  plan.avoid=[...new Set([...(plan.avoid ?? []),...exclusions])];
  function clarify(question:string) {
    const first=question.split('?')[0].trim();
    say(first+'?');state.question=first+'?';state.request=message;
  }
  function choose(field:'target'|'replacement',options:Option[],question:string) {
    const shown=options.slice(0,5);
    state.choice={plan,field,options:shown};
    clarify(question+' ('+shown.map((o,i)=>(i+1)+'. '+o.label+' ['+o.id+']').join(' / ')+')');
  }
  if(plan.action==='clarify') {clarify(plan.question || 'Which dish would you like');return state;}
  if(plan.action==='preview') {await preview();return state;}
  if(plan.action==='cart') {say(cart.items.length?'Your cart totals ₹'+cart.total+'.':'Your cart is empty.');return state;}
  if(plan.action==='track' || plan.action==='cancel') {
    const orderId=plan.orderId || previous.lastOrder;
    if(!orderId) {clarify('What is the order ID');return state;}
    const order=await invoke<{status:string}>(plan.action==='track'?'track_order':'cancel_order',{orderId});
    say('Order '+orderId+' is '+order.status.toLowerCase().replaceAll('_',' ')+'.');return state;
  }
  async function change(dishId:string,quantity:number,replaceDishId?:string) {
    try {
      cart=await invoke<Cart>('add_to_cart',{dishId,quantity,...(replaceDishId?{replaceDishId}:{}),
        ...(plan.maxPrice!==undefined?{maxTotal:plan.maxPrice}:{}),avoidAllergens:plan.avoid,
        diet:plan.diet ?? (plan.vegetarian?'veg':undefined)});
    } catch(error) {
      const text=error instanceof Error?error.message:'';
      if(/budget|conflicts with (diet|profile)/i.test(text)) {say(text+'. Your cart is unchanged.');return;}
      throw error;
    }
    emit({type:'cart',cart});
    if(cart.items.length) {
      say('Cart updated.\n');
      await preview();
    } else say('Your cart is now empty.');
  }
  let source:Line|undefined;
  if(['swap','quantity','remove'].includes(plan.action)) {
    const lines=cart.items.filter(i=>matches(i.name,i.dishId,plan.target));
    if(!lines.length) {say('There is no matching item in your cart.');return state;}
    if(lines.length>1) {choose('target',lines.map(i=>({id:i.dishId,label:i.name})),'Which cart item should I change');return state;}
    source=lines[0];
    if(plan.action!=='swap') {
      if(plan.action==='quantity' && plan.quantity===undefined) {clarify('How many portions would you like');return state;}
      await change(source.dishId,plan.action==='remove'?0:plan.quantity!);return state;
    }
  }
  const quantity=plan.quantity ?? source?.quantity ?? 1;
  const cap=Math.min(plan.maxPrice ?? Infinity,budget);
  if(cap<0) {say('No dish fits that budget.');return state;}
  let candidates:Dish[]=[];
  if(cart.items.length) {
    const menu=await invoke<{dishes:Dish[]}>('get_menu',{restaurantId:cart.items[0].restaurantId});
    candidates=menu.dishes.filter(d=>d.matchesProfile);
  } else {
    let offset:number|null=0;
    do {
      const result:{restaurants:{matchingDishes:Dish[]}[];nextOffset:number|null}=await invoke('search_restaurants',{
        offset,limit:10,maxPrice:cap,...(plan.cuisine?{cuisine:plan.cuisine}:{}),...(plan.vegetarian?{veg:true}:{}),
        ...(plan.maxEta!==undefined?{maxEta:plan.maxEta}:{})});
      candidates.push(...result.restaurants.flatMap(r=>r.matchingDishes));offset=result.nextOffset;
    } while(offset!==null);
  }
  const oldDish=candidates.find(d=>d.id===source?.dishId);
  const milder=plan.replacement==='less spicy';
  const target=source?(milder?undefined:plan.replacement):plan.target;
  const eligible=candidates.filter(d=>matches(d.name,d.id,target) && (!source || !cart.items.some(line=>line.dishId===d.id)) &&
    (!milder || (oldDish && d.spice_level<oldDish.spice_level)) && (!plan.spicy || d.spice_level>=4) &&
    (!plan.vegetarian || d.veg_type==='veg') && (plan.maxEta===undefined || d.etaMinutes<=plan.maxEta) &&
    !d.allergens.some(a=>plan.avoid?.some(b=>normalized(a)===normalized(b))) &&
    cart.total-(source?.subtotal ?? cart.items.find(i=>i.dishId===d.id)?.subtotal ?? 0)+quantity*d.price<=cap)
    .sort((a,b)=>a.price-b.price || a.etaMinutes-b.etaMinutes || a.id.localeCompare(b.id));
  if(!eligible.length) {say('I couldn’t find an eligible dish within those constraints. Your cart is unchanged.');return state;}
  const option=(d:Dish)=>({id:d.id,label:d.name+' · ₹'+d.price+' · '+d.etaMinutes+' min'});
  if(plan.action==='find' || (!milder && eligible.length>1 && target)) {
    if(plan.action==='find') plan.action='add';
    choose(source?'replacement':'target',eligible.map(option),'Which dish would you like');return state;
  }
  if(!target && !milder && !plan.spicy && !plan.maxPrice && !plan.cuisine && !plan.vegetarian && !plan.maxEta) {
    choose('target',eligible.map(option),'Which dish would you like');return state;
  }
  await change(eligible[0].id,quantity,source?.dishId);return state;
}



