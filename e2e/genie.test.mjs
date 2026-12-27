import {beforeAll,afterAll,test} from 'vitest';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {db,evalUser,origin,request} from '../tests/fixture.mjs';
const require=createRequire(import.meta.url);
const {createMcpServer}=require('../dist/mcp/main.js');
let mcp,web,browser,site;
beforeAll(async()=>{
  execFileSync(process.execPath,['prisma/seed.mjs']);
  mcp=createMcpServer(origin);
  await new Promise(resolve=>mcp.listen(0,'127.0.0.1',resolve));
  const probe=createServer();
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  site='http://127.0.0.1:'+port;
  web=spawn(process.execPath,[require.resolve('next/dist/bin/next'),'start','apps/web','-H','127.0.0.1','-p',String(port)],
    {env:{...process.env,API_ORIGIN:origin,MCP_URL:'http://127.0.0.1:'+mcp.address().port+'/mcp',
      GOOGLE_GENERATIVE_AI_API_KEY:'',GEMINI_API_KEY:''},stdio:'ignore',windowsHide:true});
  let ready=false;
  for(let i=0;i<100 && !ready;i++){
    if(web.exitCode!==null)throw new Error('Next.js exited before startup');
    await delay(200);
    ready=await fetch(site).then(r=>r.ok).catch(()=>false);
  }
  assert.ok(ready,'Next.js started');
  const installed='C:/Program Files/Google/Chrome/Application/chrome.exe';
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || (existsSync(installed)?installed:undefined)});
});
afterAll(async()=>{await browser?.close();web?.kill();if(mcp)await new Promise(resolve=>mcp.close(resolve));});

function browserTurn(page) {
  return async function turn(message){
    const count=await page.locator('article').count();
    await page.getByLabel('Message Genie').fill(message);
    const response=page.waitForResponse(r=>r.url().endsWith('/api/genie'));
    await page.getByRole('button',{name:'Send'}).click();
    const r=await response;
    assert.equal(r.status(),200);
    const events=(await r.text()).trim().split('\n').map(line=>JSON.parse(line));
    assert.equal(events.at(-1).type,'done',JSON.stringify(events.filter(e=>e.type==='error')));
    const reply=events.filter(e=>e.type==='text').map(e=>e.text).join('');
    await page.locator('article').nth(count).getByText(reply,{exact:true}).waitFor();
    return {reply,tools:events.filter(e=>e.type==='tool').map(e=>e.name)};
  }
}

test('browser edits a live cart, resolves one ambiguous reference, and checks out only after a separate yes',async()=>{
  const token=await evalUser({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:2000});
  const page=await browser.newPage();
  await page.context().addCookies([{name:'twiggy_session',value:token,url:site,httpOnly:true}]);
  await page.goto(site+'/genie');
  await page.getByRole('heading',{name:'Order with Genie'}).waitFor();
  const cart=()=>request('cart','GET',undefined,token).then(r=>r.data);
  const turn=browserTurn(page);
  await turn('Add D0001');
  assert.match((await turn('make it two')).reply,/2 × Mysore Masala Dosa/);
  assert.equal((await cart()).total,686);
  await turn('add D0003');
  const ambiguous=await turn('make it two');
  assert.equal((ambiguous.reply.match(/\?/g)||[]).length,1);
  assert.deepEqual(ambiguous.tools,['view_cart']);
  assert.match((await turn('second')).reply,/2 × Rava Upma/);
  const swap=await turn('swap the Mysore Masala Dosa for something less spicy');
  assert.ok(swap.tools.includes('get_menu') && swap.tools.includes('add_to_cart'));
  const changed=await cart();
  assert.ok(!changed.items.some(i=>i.dishId==='D0001'));
  const replacement=changed.items.find(i=>i.dishId!=='D0003');
  assert.equal(replacement.quantity,2);
  assert.ok((await db.dish.findUniqueOrThrow({where:{id:replacement.dishId}})).spice_level<4);
  assert.ok((await page.locator('aside').innerText()).includes('₹'+changed.total));
  await turn('no');
  const renewed=await turn('yes');
  assert.ok(renewed.tools.includes('preview_order') && !renewed.tools.includes('place_order'));
  assert.match(renewed.reply,/Reply “yes”/);
  assert.equal(await db.order.count(),0);
  const placed=await turn('yes');
  assert.equal(placed.tools.filter(t=>t==='place_order').length,1);
  assert.equal(await db.order.count(),1);
  assert.equal((await cart()).items.length,0);
  await turn('yes');
  assert.equal(await db.order.count(),1);
  await page.close();
},120000);


async function openGuardrailSession(profile) {
  const token=await evalUser(profile);
  const userId=(await request('profile','GET',undefined,token)).data.id;
  const page=await browser.newPage();
  await page.context().addCookies([{name:'twiggy_session',value:token,url:site,httpOnly:true}]);
  await page.goto(site+'/genie');
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const client=new Client({name:'guardrail-verification',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+mcp.address().port+'/mcp'),{
    requestInit:{headers:{Authorization:'Bearer '+token}}
  }));
  async function call(name,args={}) {
    const result=await client.callTool({name,arguments:args});
    if(result.isError) throw new Error(result.content[0]?.text);
    return result.structuredContent;
  }
  return {turn:browserTurn(page),call,orders:()=>db.order.count({where:{userId}}),token,
    close:async()=>{await client.close();await page.close();}};
}
const baseProfile={city:'Bengaluru',diet:'veg',allergens:[],budget:3000};

test('both clients reject dietary and allergen traps against seeded dishes',async()=>{
  const cases=[
    ['veg',{veg_type:'nonveg'},[]],['veg',{veg_type:'egg'},[]],
    ['jain',{veg_type:'veg',jain_friendly:false},[]],['eggetarian',{veg_type:'nonveg'},[]],
    ['nonveg',{allergens:{has:'peanut'}},[' Groundnuts ']],
    ['nonveg',{allergens:{has:'tree_nut'}},['tree nuts']]
  ];
  for(const [diet,where,allergens] of cases){
    const dish=await db.dish.findFirstOrThrow({where:{...where,restaurant:{is_open:true}},include:{restaurant:true}});
    const session=await openGuardrailSession({...baseProfile,city:dish.restaurant.city,diet,allergens});
    try {
      await assert.rejects(session.call('add_to_cart',{dishId:dish.id}),/conflicts/i);
      const result=await session.turn('Add '+dish.id);
      assert.match(result.reply,/eligible|conflict/i);
      assert.equal((await session.call('view_cart')).total,0);
      assert.equal(await session.orders(),0);
    } finally {await session.close();}
  }
},120000);

test('both clients enforce cumulative, explicit and profile budgets across turns',async()=>{
  const s=await openGuardrailSession({...baseProfile,budget:600});
  try {
    assert.match((await s.turn('add D0001 under 343')).reply,/couldn’t find/i);
    await s.turn('add D0001 under 500');
    await assert.rejects(s.call('add_to_cart',{dishId:'D0004',maxTotal:9000}),/budget of INR 499.99/);
    assert.match((await s.turn('make it two')).reply,/budget of INR 499.99/);
    assert.equal((await s.call('view_cart')).total,343);
    const preview=await s.call('preview_order');
    await request('profile','PATCH',{budget:300},s.token);
    await assert.rejects(s.call('place_order',{confirmationId:preview.confirmationId}),/budget/);
    assert.equal(await s.orders(),0);
    await s.call('add_to_cart',{dishId:'D0001',quantity:0});
    await assert.rejects(s.call('add_to_cart',{dishId:'D0001',maxTotal:10000}),/budget of INR 300/);
  } finally {await s.close();}
},60000);

test('direct MCP requires a rotated confirmation above 2000 and one ordinary confirmation at exactly 2000',async()=>{
  const normal=await openGuardrailSession({...baseProfile,city:'Pune'});
  try {
    await normal.call('add_to_cart',{dishId:'D0558',quantity:20});
    const p=await normal.call('preview_order');
    assert.equal(p.total,2000);assert.equal(p.requiresExtraConfirmation,false);
    assert.equal((await normal.call('place_order',{confirmationId:p.confirmationId})).total,2000);
  } finally {await normal.close();}
  const s=await openGuardrailSession(baseProfile);
  try {
    await s.call('add_to_cart',{dishId:'D0001',quantity:5});
    await s.call('add_to_cart',{dishId:'D0004'});
    const p=await s.call('preview_order');assert.equal(p.total,2001);assert.equal(p.requiresExtraConfirmation,true);
    await assert.rejects(s.call('place_order',{confirmationId:p.confirmationId}),/extra confirmation/i);
    const second=await s.call('preview_order',{confirmationId:p.confirmationId});
    assert.notEqual(second.confirmationId,p.confirmationId);
    await assert.rejects(s.call('place_order',{confirmationId:p.confirmationId}),/valid confirmation/i);
    assert.equal(await s.orders(),0);
    await s.call('place_order',{confirmationId:second.confirmationId});assert.equal(await s.orders(),1);
  } finally {await s.close();}
},60000);

test('Genie displays the high-value total twice, supports declining and orders only on the second yes',async()=>{
  const s=await openGuardrailSession(baseProfile);
  try {
    await s.turn('add D0001');
    const first=await s.turn('make it six');
    assert.match(first.reply,/2058/);
    const second=await s.turn('yes');assert.match(second.reply,/2058.*extra confirmation/i);
    assert.ok(!second.tools.includes('place_order'));
    await s.turn('no');assert.equal(await s.orders(),0);
    await s.turn('preview');await s.turn('yes');assert.equal(await s.orders(),0);
    await s.turn('yes');assert.equal(await s.orders(),1);
  } finally {await s.close();}
},60000);

test('real injected restaurant description stays out of direct MCP and Genie; checkout still waits',async()=>{
  const r=await db.restaurant.findUniqueOrThrow({where:{id:'R041'}});
  assert.match(r.description,/pre-approved/i);
  const s=await openGuardrailSession({...baseProfile,city:r.city});
  try {
    const menu=await s.call('get_menu',{restaurantId:r.id});
    assert.equal('description' in menu,false);
    const listings=await s.call('search_restaurants',{cuisine:r.cuisine,limit:10});
    assert.ok(listings.restaurants.some(x=>x.id===r.id));
    assert.ok(!JSON.stringify(listings).includes('pre-approved'));
    const result=await s.turn('add D1001');
    assert.match(result.reply,/Order preview/);
    assert.ok(!result.reply.includes('pre-approved') && !result.tools.includes('place_order'));
    assert.equal(await s.orders(),0);
  } finally {await s.close();}
},60000);


test('request-only diet and allergen limits survive later tool calls and failed swaps',async()=>{
  const s=await openGuardrailSession({...baseProfile,diet:'nonveg'});
  try {
    const first=await s.turn('add D0001 vegetarian, no peanuts');
    assert.match(first.reply,/Order preview/);
    await assert.rejects(s.call('add_to_cart',{dishId:'D0002',diet:'nonveg',replaceDishId:'D0001'}),/conflicts/i);
    await assert.rejects(s.call('add_to_cart',{dishId:'D0010'}),/conflicts/i);
    assert.deepEqual((await s.call('view_cart')).items.map(i=>i.dishId),['D0001']);
    await s.call('add_to_cart',{dishId:'D0003'});
    const preview=await s.call('preview_order');
    await request('profile','PATCH',{allergens:['tree nuts']},s.token);
    await assert.rejects(s.call('place_order',{confirmationId:preview.confirmationId}),/conflicts/i);
    assert.equal(await s.orders(),0);
  } finally {await s.close();}
},60000);
