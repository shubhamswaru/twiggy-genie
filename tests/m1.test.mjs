import {test} from 'vitest';
import assert from 'node:assert/strict';
import {db,owned,request,evalUser,profile} from './fixture.mjs';

test('exact token contract for every diet, with fresh users for identical simultaneous requests', async () => {
  for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg']) {
    const data = {...profile, diet};
    const [a,b] = await Promise.all([evalUser(data), evalUser(data)]);
    assert.notEqual(a,b);
    const read = token => request('profile','GET',undefined,token);
    const [alice,bob] = await Promise.all([read(a), read(b)]);
    assert.equal(alice.status, 200);
    assert.notEqual(alice.data.id, bob.data.id);
    assert.deepEqual(alice.data, {...data, id: alice.data.id, email: null, address: null});
  }
});

test('profile updates cannot select a foreign user, and both cart and order lookups enforce ownership', async () => {
  const [a,b] = await Promise.all([evalUser(),evalUser()]);
  const id = async token => (await request('profile','GET',undefined,token)).data.id;
  const [alice,bob] = await Promise.all([id(a),id(b)]);
  assert.equal((await request('profile','PATCH',{userId:bob, city:'Mumbai'},a)).status,400);
  assert.equal((await request('profile','PATCH',{city:'Delhi',address:'Block B'},a)).status,200);
  assert.equal((await request('profile','GET',undefined,b)).data.city,'Pune');
  const cart = await db.cart.findUniqueOrThrow({where:{userId:bob}});
  const order = await db.order.create({data:{userId:bob}});
  for (const [lookup, row] of [['cart',cart],['order',order]]) {
    assert.equal((await owned[lookup](bob,row.id)).userId,bob);
    await assert.rejects(owned[lookup](alice,row.id), error => error.getStatus() === 404);
  }
});

test('signup, case-insensitive login, profile edits, logout, expiry and rejected credentials', async () => {
  const credentials = {email:'A@example.com',password:'a-long-sample-password'};
  const data = {...credentials,profile:{...profile,address:'12 Park Road'}};
  const account = await request('auth/signup','POST',data);
  assert.equal(account.status,201);
  assert.equal((await request('auth/signup','POST',data)).status,409);
  assert.equal((await request('auth/login','POST',{...credentials,password:'incorrect'})).status,401);
  const login = await request('auth/login','POST',{...credentials,email:credentials.email.toLowerCase()});
  assert.equal(login.status,200);
  assert.equal((await request('profile','PATCH',{budget:321.5},login.data.token)).data.budget,321.5);
  assert.equal((await request('auth/logout','POST',undefined,login.data.token)).status,204);
  assert.equal((await request('profile','GET',undefined,login.data.token)).status,401);
  const result = await request('profile','GET',undefined,account.data.token);
  assert.equal(result.data.address,'12 Park Road');
  await db.session.updateMany({where:{userId:result.data.id},data:{expiresAt:new Date(0)}});
  assert.equal((await request('profile','GET',undefined,account.data.token)).status,401);
});

test('invalid profiles and missing or unknown credentials are rejected', async () => {
  for (const data of [{...profile,diet:'vegan'},{...profile,budget:-1},{...profile,allergens:'nuts'},{}])
    assert.equal((await request('eval/token','POST',data)).status,400);
  for (const token of [undefined,'bad','a'.repeat(43)])
    assert.equal((await request('profile','GET',undefined,token)).status,401);
});





