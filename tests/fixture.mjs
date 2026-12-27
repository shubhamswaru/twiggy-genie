import { beforeAll, afterAll } from 'vitest';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import EmbeddedPostgres from 'embedded-postgres';



const require = createRequire(import.meta.url);
const { createApp } = require('../dist/main.js');
const { Database, OwnedRecords } = require('../dist/db.js');
let pg, app, db, owned, origin;
export {db,owned,origin,request,evalUser,profile};
const profile = {diet: 'veg', allergens: ['peanuts'], city: 'Pune', budget: 500};

beforeAll(async () => {
  const portProbe = createServer();
  await new Promise(resolve => portProbe.listen(0, '127.0.0.1', resolve));
  const port = portProbe.address().port;
  await new Promise(resolve => portProbe.close(resolve));
  const password = randomBytes(20).toString('hex');
  pg = new EmbeddedPostgres({databaseDir: await mkdtemp(join(tmpdir(), 'twiggy-test-')),
    port, user: 'twiggy', password, persistent: false, authMethod: 'scram-sha-256',
    postgresFlags: ['-h', '127.0.0.1'], autoRehydrateSymlinks: true, onLog() {}});
  await pg.initialise();
  await pg.start();
  process.env.DATABASE_URL = 'postgresql://twiggy:' + password + '@127.0.0.1:' + port + '/postgres';
  execFileSync(process.execPath, [join(require.resolve('prisma/package.json'), '..', 'build', 'index.js'), 'migrate', 'deploy'], {stdio: 'pipe'});
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  db = app.get(Database);
  owned = app.get(OwnedRecords);
});

afterAll(async () => { try { await app?.close(); } finally { await pg?.stop(); } });

async function request(path, method, body, token) {
  const response = await fetch(origin + '/api/' + path, {
    method, headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {})},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return {status: response.status, data: response.status === 204 ? null : await response.json()};
}

async function evalUser(data = profile) {
  const result = await request('eval/token', 'POST', data);
  assert.equal(result.status, 200);
  assert.deepEqual(Object.keys(result.data), ['token']);
  assert.equal(typeof result.data.token, 'string');
  return result.data.token;
}



