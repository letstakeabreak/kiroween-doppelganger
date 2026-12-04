import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createReviewServer } from '../scripts/review-server.js';

async function guestServer(t, run) {
  const server = createReviewServer({ publicDir: '/unused', run });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('guest can start one bounded run from the review origin without a key', async (t) => {
  let calls = 0;
  let finish;
  let markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  const root = await guestServer(t, async () => {
    calls++;
    markStarted();
    return new Promise(resolve => { finish = resolve; });
  });
  const endpoint = root + '/api/evaluation';
  const post = { method: 'POST', headers: { origin: root } };
  assert.equal((await (await fetch(endpoint)).json()).status, 'ready');
  assert.equal((await fetch(endpoint, { method: 'POST' })).status, 403);
  assert.equal(calls, 0);
  const first = fetch(endpoint, post);
  await started;
  assert.equal((await (await fetch(endpoint)).json()).status, 'running');
  assert.equal((await fetch(endpoint, post)).status, 409);
  assert.equal(calls, 1);
  finish({ provenance: 'fixture' });
  assert.equal((await first).status, 200);
  assert.deepEqual(await (await fetch(root + '/evaluation.json')).json(), { provenance: 'fixture' });
  assert.equal((await fetch(endpoint, post)).status, 409);
});

test('a failed run reveals no upstream details and consumes its slot', async (t) => {
  const root = await guestServer(t, async () => { throw new Error('private upstream content'); });
  const endpoint = root + '/api/evaluation';
  const post = { method: 'POST', headers: { origin: root } };
  const answer = await fetch(endpoint, post);
  assert.equal(answer.status, 502);
  assert.deepEqual(await answer.json(), { status: 'failed' });
  assert.equal((await fetch(endpoint, post)).status, 409);
  assert.equal((await fetch(root + '/evaluation.json')).status, 404);
});
