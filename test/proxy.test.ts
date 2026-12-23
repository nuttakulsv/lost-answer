import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startLostAnswer, type Options } from '../src/index.ts';
import { readRef } from '../src/operations.ts';
import { startProvider } from './provider.ts';

async function setup(
  t: TestContext,
  options: Partial<Options> = {},
  provider: Parameters<typeof startProvider>[0] = {},
) {
  const upstream = await startProvider(provider);
  const proxy = await startLostAnswer({ target: upstream.url, ...options });
  t.after(async () => {
    await proxy.close();
    upstream.close();
  });
  const charge = (key?: string, body = '{"amount":100}', headers: Record<string, string> = {}) =>
    fetch(`${proxy.url}/charges`, {
      method: 'POST',
      body,
      headers: { ...(key && { 'idempotency-key': key }), ...headers },
    }).then(
      async (res) => ({ status: res.status, body: (await res.json().catch(() => null)) as any }),
      () => null,
    );
  const get = (path: string) => fetch(proxy.url + path).then((res) => res.text());
  const verdicts = () => proxy.report().map((r) => r.verdict);
  return { upstream, proxy, charge, get, verdicts };
}

test('the money is taken, the app gets no answer and gives up', async (t) => {
  const { charge, verdicts, upstream } = await setup(t);
  assert.equal(await charge('a'), null);
  assert.equal(upstream.charges.length, 1);
  assert.deepEqual(verdicts(), ['never-found-out']);
});

test('a retry with the same key is safe', async (t) => {
  const { charge, verdicts } = await setup(t);
  await charge('a');
  assert.equal((await charge('a'))?.body.id, 'ch_1');
  assert.deepEqual(verdicts(), ['safe']);
});

test('a retry with a new key, or none, charges twice', async (t) => {
  const { charge, verdicts } = await setup(t);
  await charge('a');
  await charge('b');
  await charge(undefined, '{"amount":7}');
  await charge(undefined, '{"amount":7}');
  assert.deepEqual(verdicts(), ['done-twice', 'done-twice']);
});

test('a provider that ignores the key is caught by its ids', async (t) => {
  const { charge, verdicts } = await setup(t, {}, { honoursKeys: false });
  await charge('a');
  await charge('a');
  assert.deepEqual(verdicts(), ['done-twice']);
});

test('looking the charge up is safe, by key, id or in a list', async (t) => {
  for (const path of ['/charges/a', '/charges/ch_1', '/charges?limit=5']) {
    const { charge, get, verdicts } = await setup(t);
    await charge('a');
    await get(path);
    assert.deepEqual(verdicts(), ['safe'], path);
  }
});

test('looking up another charge does not count', async (t) => {
  const { charge, get, verdicts } = await setup(t);
  await charge('a');
  await get('/charges/ch_12');
  assert.deepEqual(verdicts(), ['never-found-out']);
});

test('a refund shows that the app knows', async (t) => {
  const { charge, verdicts, proxy } = await setup(t, { only: '/charges', times: 1 });
  await charge('a');
  const refund = () => fetch(`${proxy.url}/charges/ch_1/refund`, { method: 'POST' });
  await refund().catch(() => {});
  await refund();
  assert.equal(verdicts()[0], 'safe');
});

test('a declined charge took no money', async (t) => {
  const { charge, verdicts } = await setup(t);
  await charge('a', 'declined');
  assert.deepEqual(verdicts(), ['nothing-happened']);
});

test('late: asking too early does not count, asking afterwards does', async (t) => {
  const { charge, get, verdicts, upstream } = await setup(t, { mode: 'late', delayMs: 80 });
  assert.equal(await charge('a'), null);
  assert.equal(upstream.charges.length, 0);
  await get('/charges/a');
  await sleep(150);
  assert.equal(upstream.charges.length, 1);
  assert.deepEqual(verdicts(), ['never-found-out']);
  await get('/charges/a');
  assert.deepEqual(verdicts(), ['safe']);
});

test('closing waits for a late request, so the report is complete', async (t) => {
  const upstream = await startProvider();
  t.after(upstream.close);
  const proxy = await startLostAnswer({ target: upstream.url, mode: 'late', delayMs: 60 });
  await fetch(`${proxy.url}/charges`, { method: 'POST', body: 'x' }).catch(() => {});
  await proxy.close();
  assert.equal(proxy.report()[0]?.verdict, 'never-found-out');
});

test('--times loses that many answers per operation', async (t) => {
  const { charge } = await setup(t, { times: 3 });
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await charge('a'))?.status);
  assert.deepEqual(statuses, [undefined, undefined, undefined, 200]);
});

test('--ref keeps two orders with the same price apart', async (t) => {
  const { charge, verdicts } = await setup(t, { ref: 'order', times: 1 });
  await charge('a', '{"amount":5,"order":"o1"}');
  await charge('b', '{"amount":5,"order":"o2"}');
  await charge('a', '{"amount":5,"order":"o1"}');
  await charge('b', '{"amount":5,"order":"o2"}');
  assert.deepEqual(verdicts(), ['safe', 'safe']);
});

test('--ref key keeps orders apart by their keys', async (t) => {
  const { charge, verdicts } = await setup(t, { ref: 'key' });
  for (const key of ['a', 'b', 'a', 'b']) await charge(key);
  assert.deepEqual(verdicts(), ['safe', 'safe']);
});

test('a finished order does not swallow the next one with the same body', async (t) => {
  const { charge, verdicts } = await setup(t);
  for (const key of ['a', 'a', 'b', 'b']) await charge(key);
  assert.deepEqual(verdicts(), ['safe', 'safe']);
});

test('other paths pass through untouched', async (t) => {
  const { charge, verdicts } = await setup(t, { only: '/refunds' });
  assert.equal((await charge('a'))?.status, 200);
  assert.deepEqual(verdicts(), []);
});

test('an app that timed out before the answer came did not find out', async (t) => {
  const { proxy, upstream, verdicts } = await setup(t, { times: 0 }, { delayMs: 80 });
  const signal = AbortSignal.timeout(20);
  await fetch(`${proxy.url}/charges`, { method: 'POST', body: '{}', signal }).catch(() => {});
  await sleep(150);
  assert.equal(upstream.charges.length, 1);
  assert.deepEqual(verdicts(), ['never-found-out']);
  const lookup = AbortSignal.timeout(20);
  await fetch(`${proxy.url}/charges/ch_1`, { signal: lookup }).catch(() => {});
  await sleep(150);
  assert.deepEqual(verdicts(), ['never-found-out']);
});

test('live keys are refused before anything is sent', async (t) => {
  const { charge, upstream } = await setup(t);
  const basic = (key: string) => `Basic ${Buffer.from(`${key}:`).toString('base64')}`;
  for (const authorization of ['Bearer sk_live_1', basic('skey_5abc'), basic('rk_live_1')]) {
    assert.equal((await charge('a', '{}', { authorization }))?.status, 400, authorization);
  }
  assert.equal(upstream.seen.length, 0);
  await charge('a', '{}', { authorization: basic('skey_test_5abc') });
  assert.equal(upstream.seen.length, 1);
});

test('a provider that is down is not blamed on the app', async (t) => {
  const { charge, verdicts, upstream } = await setup(t);
  upstream.close();
  await charge('a');
  assert.deepEqual(verdicts(), ['nothing-happened']);
});

test('ref is read from JSON and from forms', () => {
  const read = (body: string) => readRef(Buffer.from(body), 'metadata.order');
  assert.equal(read('{"metadata":{"order":12}}'), '12');
  assert.equal(read('amount=5&metadata[order]=12'), '12');
  assert.equal(read('{"amount":5}'), undefined);
});
