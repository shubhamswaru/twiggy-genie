import {test,expect,vi} from 'vitest';
import {planTurn} from '../apps/web/genie/planner';

test('Gemini provider adapter maps a free-form ordering request to structured constraints',async()=>{
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY','fixture-only');
  const intent={action:'add',target:null,replacement:null,quantity:1,maxPrice:299.99,maxEta:30,
    cuisine:null,vegetarian:true,spicy:true,avoid:['peanut'],question:null,orderId:null};
  const provider=vi.fn(async(url:RequestInfo|URL,options?:RequestInit)=>{
    expect(String(url)).toContain('generativelanguage.googleapis.com');
    const sent=JSON.parse(String(options?.body));
    expect(JSON.stringify(sent.contents)).toContain('under ₹300');
    return Response.json({candidates:[{content:{role:'model',parts:[{text:JSON.stringify(intent)}]},
      finishReason:'STOP',index:0}],usageMetadata:{promptTokenCount:40,candidatesTokenCount:30,totalTokenCount:70}});
  });
  vi.stubGlobal('fetch',provider);
  try {
    const usage=vi.fn();
    const plan=await planTurn("Order something spicy under ₹300 within 30 minutes, vegetarian and no peanuts.","{}",usage);
    expect(plan).toMatchObject({action:'add',maxPrice:299.99,maxEta:30,spicy:true,vegetarian:true,avoid:['peanut']});
    expect(provider).toHaveBeenCalledTimes(1);
    expect(usage).toHaveBeenCalledWith(expect.objectContaining({input:40,output:30}));
  } finally {vi.unstubAllEnvs();vi.unstubAllGlobals();}
});

