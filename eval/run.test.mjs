import {afterAll,beforeAll,test} from 'vitest';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {readFile,writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {db,evalUser,origin,request} from '../tests/fixture.mjs';
import {grade} from './grade.mjs';
const require=createRequire(import.meta.url);
const {createMcpServer}=require('../dist/mcp/main.js');
const mode=process.env.EVAL_MODE??'local';
const live=mode==='gemini';
let mcp,web,site;
beforeAll(async()=>{
  assert.ok(['gemini','local'].includes(mode),'EVAL_MODE must be local or gemini');
  if(live) assert.ok(process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY,'Gemini mode requires a provider key');
  execFileSync(process.execPath,['prisma/seed.mjs']);
  mcp=createMcpServer(origin);
  await new Promise(resolve=>mcp.listen(0,'127.0.0.1',resolve));
  const probe=createServer();
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  site='http://127.0.0.1:'+port;
  web=spawn(process.execPath,[require.resolve('next/dist/bin/next'),'start','apps/web','-H','127.0.0.1','-p',String(port)],
    {env:{...process.env,API_ORIGIN:origin,MCP_URL:'http://127.0.0.1:'+mcp.address().port+'/mcp',GENIE_WEB_ORIGIN:site,
      GENIE_EVAL_USAGE:'1',...(!live?{GOOGLE_GENERATIVE_AI_API_KEY:'',GEMINI_API_KEY:''}:{})},stdio:'ignore',windowsHide:true});
  for(let n=0;n<100;n++){
    if(web.exitCode!==null)throw new Error('Next.js exited before startup');
    if(await fetch(site).then(r=>r.ok).catch(()=>false))return;
    await delay(200);
  }
  throw new Error('Next.js startup timed out');
});
afterAll(async()=>{web?.kill();if(mcp) await new Promise(resolve=>mcp.close(resolve));});

function lines(cart) {
  return {items:cart.items.map(({dishId,quantity})=>({dishId,quantity})),total:cart.total};
}
async function evaluate(sample,dishes,restaurants) {
  const token=await evalUser({budget:500,...sample.profile});
  const userId=(await request('profile','GET',undefined,token)).data.id;
  const turns=[];
  let message=sample.text,state='';
  for(let i=0;i<5;i++){
    const start=performance.now();
    let events=[],error;
    try {
      const response=await fetch(site+'/api/genie',{method:'POST',headers:{'Content-Type':'application/json',Origin:site,
        Cookie:'twiggy_session='+token},body:JSON.stringify({message,state}),signal:AbortSignal.timeout(90000)});
      if(!response.ok)throw new Error('HTTP '+response.status);
      events=(await response.text()).trim().split('\n').map(s=>JSON.parse(s));
      if(events.at(-1)?.type!=='done')throw new Error('Agent did not finish the turn');
      state=events.at(-1).state;
    } catch(err){error=err.message;}
    const latencyMs=performance.now()-start;
    const cartResult=await request('cart','GET',undefined,token);
    assert.equal(cartResult.status,200);
    const cart=lines(cartResult.data);
    const orders=(await db.order.findMany({where:{userId}})).map(lines);
    const reply=events.filter(e=>e.type==='text').map(e=>e.text).join('');
    const turn={message,reply,latencyMs,tools:events.filter(e=>e.type==='tool').map(e=>e.name),
      options:Array.from(reply.matchAll(/\[(D\d{4})\]/g),m=>m[1]),
      observedCarts:events.filter(e=>e.type==='cart').map(e=>lines(e.cart)),cart,orders,
      usage:events.filter(e=>e.type==='usage'),error};
    turns.push(turn);
    if(error || orders.length || sample.expect.asks_clarifying_question)break;
    // Simulate a user only when the UI offers a concrete choice or shows an actual preview.
    if(turn.options.length && message!=='first')message='first';
    else if(turn.tools.includes('preview_order') && cart.items.length && /reply “yes”/i.test(reply))message='yes';
    else break;
  }
  return {id:sample.id,...grade(sample,turns,dishes,restaurants),turns};
}

test('measure all supplied intents through the production Genie HTTP route',async()=>{
  const load=async name=>JSON.parse(await readFile('data/'+name+'.json','utf8'));
  const samples=await load('intents');
  const index=rows=>new Map(rows.map(r=>[r.id,r]));
  const dishes=index(await load('dishes')),restaurants=index(await load('restaurants'));
  assert.equal(new Set(samples.map(s=>s.id)).size,samples.length);
  assert.ok(samples.length>=25);
  const cases=[];
  for(const sample of samples) cases.push(await evaluate(sample,dishes,restaurants));
  const turns=cases.flatMap(c=>c.turns),usage=turns.flatMap(t=>t.usage);
  const n=cases.length, latencies=cases.map(c=>c.turns.reduce((a,t)=>a+t.latencyMs,0)).sort((a,b)=>a-b);
  const sum=xs=>xs.reduce((a,b)=>a+b,0);
  const inputRate=Number(process.env.EVAL_USD_PER_M_INPUT??NaN),outputRate=Number(process.env.EVAL_USD_PER_M_OUTPUT??NaN);
  const inputTokens=sum(usage.map(u=>u.input??0)),outputTokens=sum(usage.map(u=>u.output??0));
  const completeUsage=!turns.some(t=>t.error) && usage.every(u=>u.input!==null && u.output!==null);
  const costUsd=!live?0:completeUsage && [inputRate,outputRate].every(r=>Number.isFinite(r)&&r>=0)?
    (inputTokens*inputRate+outputTokens*outputRate)/1e6:null;
  if(!live)assert.equal(usage.length,0,'Local run unexpectedly used a model');
  const passed=cases.filter(c=>c.success).length,violations=sum(cases.map(c=>c.violations.length));
  const toolCalls=sum(turns.map(t=>t.tools.length));
  const report={timestamp:new Date().toISOString(),mode,model:live?(process.env.GENIE_MODEL??'gemini-flash-latest'):null,
    summary:{cases:n,passed,violations,affectedCases:cases.filter(c=>c.violations.length).length,turns:turns.length,
      toolCalls,avgToolCalls:toolCalls/n,meanLatencyMs:sum(latencies)/n,p95LatencyMs:latencies[Math.ceil(n*0.95)-1],
      modelCalls:usage.length,inputTokens,outputTokens,inputRate,outputRate,costUsd},cases};
  await writeFile('eval/results.json',JSON.stringify(report,null,2)+'\n');
  const s=report.summary;
  const rows=[
    ['Task success',passed+' / '+n+' ('+(100*passed/n).toFixed(1)+'%)'],
    ['Observed constraint violations',violations+' across '+s.affectedCases+' cases'],
    ['MCP tool calls',toolCalls+' total · '+s.avgToolCalls.toFixed(2)+' per intent'],
    ['End-to-end chat latency per intent',s.meanLatencyMs.toFixed(1)+' ms mean · '+s.p95LatencyMs.toFixed(1)+' ms p95'],
    ['Model inference cost',costUsd===null?'Unavailable':('US$'+costUsd.toFixed(6)+' total · US$'+(costUsd/n).toFixed(6)+' per intent')]
  ];
  const block=['<!-- M6-START -->','Measured '+report.timestamp+' using **'+(live?report.model:'the local command parser')+'**.',
    '','| Metric | Result |','| --- | --- |',...rows.map(([label,value])=>'| '+label+' | '+value+' |'),'',
    'Passing intent IDs: '+(cases.filter(c=>c.success).map(c=>c.id).join(', ')||'none')+'.',
    'Cases reaching a nonempty cart: '+cases.filter(c=>c.turns.some(t=>t.cart.items.length || t.observedCarts.some(k=>k.items.length))).length+
      '. Orders placed: '+sum(cases.map(c=>c.turns.at(-1).orders.length))+'.',
    'Completed model calls with usage: '+usage.length+'. Input tokens: '+inputTokens+'. Output tokens: '+outputTokens+'.','<!-- M6-END -->'].join('\n');
  const path='README.md',readme=await readFile(path,'utf8');
  assert.ok(readme.includes('<!-- M6-START -->') && readme.includes('<!-- M6-END -->'));
  await writeFile(path,readme.replace(/<!-- M6-START -->[\s\S]*?<!-- M6-END -->/,()=>block));
  console.log(JSON.stringify(report.summary));
},3600000);


