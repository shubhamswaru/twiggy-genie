import {generateText,Output} from 'ai';
import {createGoogleGenerativeAI} from '@ai-sdk/google';
import {z} from 'zod';
import type {Plan,Usage} from './types';

const schema=z.object({
  action:z.enum(['find','add','quantity','remove','swap','cart','preview','track','cancel','clarify']),
  target:z.string().nullable(),replacement:z.string().nullable(),quantity:z.number().int().min(0).max(99).nullable(),
  maxPrice:z.number().nonnegative().nullable(),maxEta:z.number().int().nonnegative().nullable(),
  cuisine:z.string().nullable(),vegetarian:z.boolean().nullable(),spicy:z.boolean().nullable(),
  avoid:z.array(z.string()),question:z.string().nullable(),orderId:z.string().nullable()
});
const words=['zero','one','two','three','four','five','six','seven','eight','nine','ten'];
export async function planTurn(message:string,context:string,onUsage?:(usage:Usage)=>void):Promise<Plan> {
  const text=message.trim().toLowerCase().replace(/[.!?]+$/,'');
  if (/^(?:check\s*out|preview(?: my| the)?(?: cart| order)?|place (?:my|the) order|order now)$/.test(text)) return {action:'preview'};
  if (/^(?:show |view )?(?:my |the )?cart$/.test(text)) return {action:'cart'};
  const quantity=/^make (?:it|that) (\w+)$/.exec(text);
  if(quantity) {
    const n=/^\d+$/.test(quantity[1])?Number(quantity[1]):words.indexOf(quantity[1]);
    if(n>=0 && n<=99) return {action:'quantity',quantity:n};
  }
  const add=/^(?:add|order) (D\d{4})(?:[,\s]+(?:(?:under|below|up to|at most)\s*(?:₹|rs\.?|inr)?\s*[\d,.]+|(?:no|avoid|without)\s+(?:peanuts?|groundnuts?|tree[ _-]nuts?|nuts?|dairy|milk|shellfish|gluten|eggs?|soy)|vegetarian|veg|jain|eggetarian))*$/i.exec(text);
  if(add) return {action:'add',target:add[1].toUpperCase()};
  const swap=/^(?:swap|replace) (.+?) (?:with|for) (?:something |a dish (?:that is )?)?(less spicy|milder)$/i.exec(text);
  if(swap) return {action:'swap',target:swap[1].replace(/^the /,''),replacement:'less spicy'};
  const key=process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if(key) {
    const google=createGoogleGenerativeAI({apiKey:key});
    const result=await generateText({model:google(process.env.GENIE_MODEL || 'gemini-flash-latest'),
      output:Output.object({schema}),system:'Interpret one food ordering turn. Use null for absent fields. Never invent IDs or constraints. A request to order or checkout is an add or preview, never permission to place. Use find for recommendations and add for a requested purchase. Under a rupee amount means strictly less (subtract 0.01). For milder swaps set replacement to "less spicy". For missing information ask exactly one short question. Keep target to the food name or ID. Set avoid to explicit allergens. Use clarify for unsupported constraints.',
      prompt:JSON.stringify({context,userMessage:message}),maxRetries:1});
    onUsage?.({type:'usage',model:result.response.modelId,input:result.totalUsage.inputTokens ?? null,
      output:result.totalUsage.outputTokens ?? null});
    return Object.fromEntries(Object.entries(result.output).filter(([,v])=>v!==null)) as Plan;
  }
  // A small, explicit command vocabulary keeps common ordering turns available offline.
  if (/^(?:show|track)(?: my| the)? order$/.test(text)) return {action:'track'};
  if (/^cancel(?: my| the)? order$/.test(text)) return {action:'cancel'};
  const named=/^(add|order|find|remove) (?:the |a )?([\w -]{1,70})$/.exec(text);
  if(named && !/\b(under|without|within|no|less|and|something)\b/.test(named[2])) {
    return {action:named[1]==='order'?'add':named[1] as 'add'|'find'|'remove',target:named[2]};
  }
  return {action:'clarify',question:'Which dish would you like? You can give me its name or menu ID.'};
}



