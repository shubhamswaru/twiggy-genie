import {beforeAll, test} from 'vitest';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {db,request,evalUser} from './fixture.mjs';

process.env.ORDER_STEP_MS = '1200';
const profile = {city:'Bengaluru',diet:'nonveg',allergens:[],budget:1500};
const dataset = async name => JSON.parse(await readFile(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
const [restaurants,dishes] = await Promise.all([dataset('restaurants'),dataset('dishes')]);
const r1 = restaurants.find(r => r.id === 'R001');
let token;
beforeAll(async () => {
  for (let i=0;i<2;i++) execFileSync(process.execPath,['prisma/seed.mjs']);
  token = await evalUser(profile);
});
const api = (path,method='GET',body,who=token) => request(path,method,body,who);
const item = (id,quantity,who=token) => api('cart/items/'+id,'PUT',{quantity},who);

test('repeatable catalogue seed; menus retain dataset IDs, prices, dietary fields and all 25 dishes', async () => {
  assert.equal(await db.restaurant.count(),120);
  assert.equal(await db.dish.count(),3000);
  const {status,data} = await api('restaurants/R001/menu');
  assert.equal(status,200);
  assert.equal(data.locationSource,'city_center');
  assert.equal(data.dishes.length,25);
  assert.deepEqual(data.dishes.map(({etaMinutes,matchesProfile,...dish})=>dish),dishes.filter(d=>d.restaurant_id==='R001'));
  assert.equal((await api('restaurants/missing/menu')).status,404);
  assert.equal((await request('restaurants','GET')).status,401);
});

test('ETA uses the delivery pin and per-dish prep time; the boundary is inclusive', async () => {
  const who = await evalUser(profile);
  const menu = () => api('restaurants/R001/menu','GET',undefined,who);
  await api('profile/delivery-location','PUT',{lat:r1.lat,lng:r1.lng},who);
  const same = (await menu()).data;
  assert.equal(same.travelMinutes,0);
  assert.equal(same.locationSource,'address_pin');
  assert.equal(same.dishes[0].etaMinutes,10);
  await api('profile/delivery-location','PUT',{lat:r1.lat+0.025,lng:r1.lng},who);
  const far = (await menu()).data;
  assert.ok(Math.abs(far.distanceKm-2.780)<0.002);
  assert.equal(far.travelMinutes,7);
  assert.equal(far.dishes[0].etaMinutes,17);
  for(const [cap,expected] of [[16,false],[17,true]]) {
    const result = await api('restaurants?maxEta='+cap,'GET',undefined,who);
    assert.equal(result.data.flatMap(r=>r.matchingDishes).some(d=>d.id==='D0001'),expected);
  }
  await api('profile','PATCH',{address:'New delivery address'},who);
  assert.equal((await menu()).data.locationSource,'city_center');
});

test('combined cuisine, veg, price, rating and ETA filters return exactly the matching dishes', async () => {
  const who = await evalUser(profile);
  await api('profile/delivery-location','PUT',{lat:r1.lat,lng:r1.lng},who);
  const result = await api('restaurants?cuisine=south%20indian&veg=true&maxPrice=300&minRating=4&maxEta=40','GET',undefined,who);
  assert.equal(result.status,200);
  const expected = [];
  for(const r of restaurants.filter(r=>r.is_open && r.city==='Bengaluru' && r.cuisine==='South Indian' && r.rating>=4)) {
    const rad = Math.PI/180;
    const arc = Math.acos(Math.min(1,Math.sin(r1.lat*rad)*Math.sin(r.lat*rad)+Math.cos(r1.lat*rad)*Math.cos(r.lat*rad)*Math.cos((r.lng-r1.lng)*rad)));
    const minutes = r.id===r1.id ? 0 : Math.ceil(6371*arc/25*60);
    expected.push(...dishes.filter(d=>d.restaurant_id===r.id && d.veg_type==='veg' && d.price<=300 && d.prep_minutes+minutes<=40).map(d=>d.id));
  }
  assert.ok(expected.length>0);
  assert.deepEqual(result.data.flatMap(r=>r.matchingDishes.map(d=>d.id)).sort(),expected.sort());
  assert.deepEqual((await api('restaurants?maxPrice=0')).data,[]);
  assert.equal((await api('restaurants?veg=maybe')).status,400);
  assert.equal((await api('restaurants?minRating=6')).status,400);
});

test('cart edits are isolated, and closed restaurants are rejected at add and checkout', async () => {
  const [a,b] = await Promise.all([evalUser(profile),evalUser(profile)]);
  const closed = restaurants.find(r=>!r.is_open && r.city===profile.city);
  assert.equal((await item(dishes.find(d=>d.restaurant_id===closed.id).id,1,a)).status,409);
  assert.equal((await item('D0001',2,a)).data.total,686);
  assert.deepEqual((await api('cart','GET',undefined,b)).data.items,[]);
  assert.equal((await item('D0001',3,a)).data.total,1029);
  const {confirmationId} = (await api('orders/preview','POST',undefined,a)).data;
  await db.restaurant.update({where:{id:r1.id},data:{is_open:false}});
  try {
    assert.equal((await api('orders','POST',{confirmationId},a)).status,409);
    assert.equal((await api('cart','GET',undefined,a)).data.total,1029);
  } finally { await db.restaurant.update({where:{id:r1.id},data:{is_open:true}}); }
  const failedSwap = await api('cart/items/missing','PUT',{quantity:1,replaceDishId:'D0001'},a);
  assert.equal(failedSwap.status,404);
  assert.equal((await api('cart','GET',undefined,a)).data.total,1029);
  const swapped = await api('cart/items/D0002','PUT',{quantity:1,replaceDishId:'D0001'},a);
  assert.deepEqual(swapped.data.items.map(i=>i.dishId),['D0002']);
  assert.equal((await item('D0002',0,a)).data.total,0);
});

test('checkout is atomic under concurrent calls; order access is isolated and cancellation is terminal', async () => {
  const [a,b] = await Promise.all([evalUser(profile),evalUser(profile)]);
  await item('D0001',2,a);
  const {confirmationId} = (await api('orders/preview','POST',undefined,a)).data;
  const results = await Promise.all([api('orders','POST',{confirmationId},a),api('orders','POST',{confirmationId},a)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
  const order = results.find(r=>r.status===201).data;
  assert.equal(order.total,686);
  assert.equal(order.items[0].quantity,2);
  assert.deepEqual((await api('cart','GET',undefined,a)).data.items,[]);
  const path = 'orders/'+order.id;
  assert.equal((await api(path,'GET',undefined,b)).status,404);
  assert.equal((await api(path+'/cancel','POST',undefined,b)).status,404);
  assert.equal((await api(path+'/cancel','POST',undefined,a)).data.status,'CANCELLED');
  await delay(1600);
  assert.equal((await api(path,'GET',undefined,a)).data.status,'CANCELLED');
});

test('background simulator persists every stage and stops at delivery', async () => {
  const who = await evalUser(profile);
  await item('D0001',1,who);
  const {confirmationId} = (await api('orders/preview','POST',undefined,who)).data;
  const result = await api('orders','POST',{confirmationId},who);
  assert.equal(result.status,201);
  const path = 'orders/'+result.data.id;
  const seen = [result.data.status];
  const deadline = Date.now()+12000;
  while(seen.at(-1)!=='DELIVERED' && Date.now()<deadline) {
    await delay(100);
    const order = (await api(path,'GET',undefined,who)).data;
    if(order.status!==seen.at(-1)) seen.push(order.status);
  }
  assert.deepEqual(seen,['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED']);
  assert.equal((await api(path+'/cancel','POST',undefined,who)).status,409);
  assert.equal((await db.order.findUniqueOrThrow({where:{id:result.data.id}})).nextStepAt,null);
},15000);



