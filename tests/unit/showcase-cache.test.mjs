import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { purgeShowcaseCache } from '../../server/showcaseCache.js';

const secret = 'a'.repeat(64);
const now = 1800000000000;
const env = { VERCEL_ENV: 'production', SEO_PROXY_SECRET: secret };
function signed(slugs = ['studio'], timestamp = now / 1000, key = secret, purpose = 'showcase-cache-v1') {
  const message = `${purpose}\n${timestamp}\n${[...new Set(slugs)].sort().join(',')}`;
  return { slugs, timestamp, signature: createHmac('sha256', key).update(message).digest('hex') };
}
async function request(body = signed(), { method = 'POST', ...options } = {}) {
  const calls = [];
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end() {} };
  await purgeShowcaseCache({ method, body }, res, { env, now, deleteTags: async (tags) => calls.push(tags), ...options });
  return { res, calls };
}

test('cache purge authenticates, deduplicates and removes only the specified business tags', async () => {
  const { res, calls } = await request(signed(['studio-b', 'studio-a', 'studio-a']));
  assert.equal(res.statusCode, 204);
  assert.deepEqual(calls, [['showcase:studio-a', 'showcase:studio-b']]);
  assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('cache purge rejects unsigned, malformed and oversized requests without clearing anything', async () => {
  for (const body of [null, {}, '', signed([]), { ...signed(), signature: 'x' },
    signed(['../all']), signed(['a'.repeat(201)]), signed(Array(17).fill('studio')),
    { ...signed(), timestamp: '1800000000' }]) {
    const { res, calls } = await request(body);
    assert.equal(res.statusCode, 400);
    assert.deepEqual(calls, []);
  }
});

test('cache purge rejects bad signatures, stale/future requests, tampering and another signing purpose', async () => {
  for (const body of [signed(['studio'], now / 1000, 'b'.repeat(64)),
    signed(['studio'], now / 1000 - 301), signed(['studio'], now / 1000 + 301),
    { ...signed(), slugs: ['other-business'] }, signed(['studio'], now / 1000, secret, 'public_seo')]) {
    const { res, calls } = await request(body);
    assert.equal(res.statusCode, 403);
    assert.deepEqual(calls, []);
  }
});

test('cache purge is POST-only and cannot run on a preview or without its server secret', async () => {
  const method = await request(signed(), { method: 'GET' });
  assert.equal(method.res.statusCode, 405);
  assert.equal(method.res.headers.Allow, 'POST');
  for (const override of [{}, { ...env, VERCEL_ENV: 'preview' }, { ...env, SEO_PROXY_SECRET: 'invalid' }]) {
    const { res, calls } = await request(signed(), { env: override });
    assert.equal(res.statusCode, 503);
    assert.deepEqual(calls, []);
  }
});

test('cache purge failure is observable, generic, and safe to retry after the database commit', async (t) => {
  const logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));
  const { res } = await request(signed(), { deleteTags: async () => { throw new Error('internal credentials'); } });
  assert.equal(res.statusCode, 503);
  assert.equal(logs.length, 1);
  assert.ok(!JSON.stringify(logs).includes(secret));
  assert.ok(!JSON.stringify(logs).includes('internal credentials'));
  assert.equal((await request()).res.statusCode, 204);
});
