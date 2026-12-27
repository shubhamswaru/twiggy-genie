import {beforeAll, afterAll, test} from 'vitest';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {db,origin,evalUser,request} from './fixture.mjs';

const require = createRequire(import.meta.url);
const {createMcpServer} = require('../dist/mcp/main.js');
const execute = promisify(execFile);
const cli = resolve('node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js');
const profile = {city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:1500};
let server, endpoint, alice, bob;
beforeAll(async () => {
  execFileSync(process.execPath,['prisma/seed.mjs']);
  server = createMcpServer(origin);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  endpoint = 'http://127.0.0.1:'+server.address().port+'/mcp';
  [alice,bob] = await Promise.all([evalUser(profile),evalUser(profile)]);
});
afterAll(async () => {
  if(server) await new Promise(resolve => server.close(resolve));
});

async function inspect(token, method, tool, args={}) {
  const flags = ['--cli','--server-url',endpoint,'--transport','http','--method',method,'--format','json','--stored-auth-only'];
  if(token) flags.push('--header','Authorization: Bearer '+token);
  if(tool) flags.push('--tool-name',tool);
  const entries = Object.entries(args);
  if(entries.length) flags.push('--tool-arg',...entries.map(([k,v])=>k+'='+v));
  let stdout;
  try {
    ({stdout} = await execute(process.execPath,[cli,...flags],{timeout:45000,maxBuffer:4*1024*1024}));
  } catch(error) {
    // Omit the child command line, which contains the test bearer credential.
    throw new Error((error.stderr+' '+error.stdout).replaceAll(token || 'no-token','[redacted]').slice(-1200));
  }
  const parsed = JSON.parse(stdout);
  const result = parsed.result ?? parsed;
  if(result.isError) throw new Error(result.content?.[0]?.text ?? 'Tool rejected');
  return result.structuredContent ?? result;
}
const call = (token,tool,args) => inspect(token,'tools/call',tool,args);

test('Inspector discovers eight typed tools, enforces bearer identity and completes confirmed checkout',async () => {
  const {tools} = await inspect(alice,'tools/list');
  assert.deepEqual(tools.map(t=>t.name).sort(),['search_restaurants','get_menu','add_to_cart','view_cart',
    'preview_order','place_order','track_order','cancel_order'].sort());
  for(const tool of tools) {
    assert.equal(tool.inputSchema.type,'object');
    assert.equal(tool.outputSchema.type,'object');
  }
  assert.deepEqual(tools.find(t=>t.name==='place_order').inputSchema.required,['confirmationId']);
  await assert.rejects(inspect('x'.repeat(43),'tools/list'),/401|unauthorized|auth_required|bearer/i);
  const search = await call(alice,'search_restaurants',{limit:1});
  assert.equal(search.restaurants.length,1);
  assert.equal((await call(alice,'get_menu',{restaurantId:'R001'})).dishes.length,25);
  await call(alice,'add_to_cart',{dishId:'D0001'});
  assert.equal((await call(bob,'view_cart')).total,0);
  await call(bob,'add_to_cart',{dishId:'D0001'});
  const preview = await call(alice,'preview_order');
  assert.equal(preview.total,343);
  await assert.rejects(call(bob,'place_order',{confirmationId:preview.confirmationId}),/valid confirmation|preview the current cart/i);
  await assert.rejects(call(alice,'place_order'),/confirmationId|invalid argument/i);
  const order = await call(alice,'place_order',{confirmationId:preview.confirmationId});
  assert.equal(order.total,343);
  assert.equal((await call(alice,'track_order',{orderId:order.id})).id,order.id);
  await assert.rejects(call(bob,'track_order',{orderId:order.id}),/not found/i);
  assert.equal((await call(alice,'cancel_order',{orderId:order.id})).status,'CANCELLED');
  await assert.rejects(call(alice,'place_order',{confirmationId:preview.confirmationId}),/empty|confirmation/i);
},300000);

test('Inspector rejects expired, superseded and edited-cart confirmations',async () => {
  const token = await evalUser(profile);
  await request('cart/items/D0001','PUT',{quantity:1},token);
  const preview = async () => (await request('orders/preview','POST',undefined,token)).data.confirmationId;
  const first = await preview();
  const second = await preview();
  await assert.rejects(call(token,'place_order',{confirmationId:first}),/preview the current cart/i);
  await db.cart.updateMany({where:{confirmationId:second},data:{confirmationExpiresAt:new Date(0)}});
  await assert.rejects(call(token,'place_order',{confirmationId:second}),/preview the current cart/i);
  const third = await preview();
  await request('cart/items/D0001','PUT',{quantity:2},token);
  await assert.rejects(call(token,'place_order',{confirmationId:third}),/preview the current cart/i);
  await assert.rejects(call(token,'place_order',{confirmationId:randomUUID()}),/preview the current cart/i);
  assert.equal((await request('orders','POST',{},token)).status,400);
  assert.equal((await request('cart','GET',undefined,token)).data.total,686);
},180000);

test('unauthenticated requests receive a bearer challenge and untrusted browser origins are refused',async () => {
  const blocked = await fetch(endpoint,{method:'POST'});
  assert.equal(blocked.status,401);
  assert.match(blocked.headers.get('www-authenticate'),/^Bearer/);
  assert.equal((await fetch(endpoint,{method:'POST',headers:{Origin:'https://untrusted.example'}})).status,403);
});
