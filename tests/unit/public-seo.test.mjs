import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { matchesGlob } from 'node:path';
import test from 'node:test';
import { serveShowcase } from '../../server/publicSeo.js';

const previewTemplate = '<!doctype html><html><head><!-- seo:start --><!-- seo:end --></head><body><div id="root"></div><script type="module" src="/assets/preview.js"></script></body></html>';
const appTemplate = '<!doctype html><html><head><title>Comvaga</title></head><body><div id="root"></div><script type="module" src="/assets/application.js"></script></body></html>';
const business = {
  id: 'business-1', slug: 'studio', name: 'Studio', business_group: 'services',
  business_type: 'Barbearia', city: 'Campinas', announcement: 'Oferta do dia',
  seo_services: [{ name: 'Atendimento exemplo', is_active: true }],
};

async function request(options = {}, { method = 'GET', slug = 'studio' } = {}) {
  const res = {
    headers: {},
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
    end(body) { this.body = body; },
  };
  await serveShowcase({ method, url: `/v/${slug}`, headers: {} }, res, {
    rpc: async () => business,
    template: async () => previewTemplate,
    appTemplate: async () => appTemplate,
    ...options,
  });
  return res;
}

for (const [name, error, status] of [
  ['transport failure', new Error('fixture transport failure'), 503],
  ['rate limit', Object.assign(new Error('fixture quota'), { rateLimited: true }), 429],
]) {
  test(`showcase SEO recovery: serves the application after ${name}`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const res = await request({ rpc: async () => { throw error; } });
    assert.equal(res.statusCode, status);
    assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(res.body, appTemplate);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['vercel-cdn-cache-control'], 'no-store');
    assert.equal(res.headers['x-robots-tag'], 'noindex');
    assert.equal(res.headers['retry-after'], '60');
  });

  test(`showcase SEO recovery: HEAD preserves ${status} headers without a body`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const res = await request({ rpc: async () => { throw error; } }, { method: 'HEAD' });
    assert.equal(res.statusCode, status);
    assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(res.headers['retry-after'], '60');
    assert.equal(res.body, undefined);
  });

  test(`showcase SEO recovery: retains plain text if the app also fails after ${name}`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const res = await request({
      rpc: async () => { throw error; },
      appTemplate: async () => { throw new Error('fixture missing application'); },
    });
    assert.equal(res.statusCode, status);
    assert.equal(res.headers['content-type'], 'text/plain; charset=utf-8');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.ok(!res.body.includes('<script'));
    assert.ok(!res.body.includes('fixture'));
  });
}

test('showcase SEO recovery: a missing server secret does not prevent delivering the app', async (t) => {
  t.mock.method(console, 'error', () => {});
  const res = await request({
    rpc: undefined,
    env: { VERCEL: '1', SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_ANON_KEY: 'sb_publishable_fixture' },
  });
  assert.equal(res.statusCode, 503);
  assert.equal(res.body, appTemplate);
});

test('showcase SEO recovery: a failed preview template can use the separate application template', async (t) => {
  t.mock.method(console, 'error', () => {});
  const res = await request({ template: async () => { throw new Error('fixture missing preview'); } });
  assert.equal(res.statusCode, 503);
  assert.equal(res.body, appTemplate);
});

test('showcase SEO recovery: invalid and nonexistent businesses remain real 404 responses', async () => {
  for (const slug of ['invalid!', 'missing-studio']) {
    let recoveryCalls = 0;
    const res = await request({
      rpc: async () => null,
      appTemplate: async () => { recoveryCalls++; return appTemplate; },
    }, { slug });
    assert.equal(res.statusCode, 404);
    assert.equal(res.headers['x-robots-tag'], 'noindex');
    assert.match(res.body, /Página inexistente/);
    assert.equal(recoveryCalls, 0);
  }
});

test('showcase SEO recovery: success keeps the public preview, metadata, and cache', async () => {
  const res = await request();
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['vercel-cdn-cache-control'], 'public, max-age=300');
  assert.equal(res.headers['vercel-cache-tag'], 'showcase:studio');
  assert.equal(res.headers['x-robots-tag'], undefined);
  assert.match(res.body, /data-public-business-preview="studio"/);
  assert.match(res.body, /rel="canonical" href="https:\/\/comvaga.com.br\/v\/studio"/);
  assert.match(res.body, /id="comvaga-business-schema"/);
  assert.match(res.body, /id="comvaga-public-business"/);
  const markup = res.body.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1]
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
  assert.equal(markup.split('Oferta do dia').length - 1, 1);
  assert.ok(!markup.includes('Atendimento exemplo'));
  assert.ok(res.body.includes('Oferece: Atendimento exemplo.'));
});

test('showcase SEO recovery: unsupported methods do not trigger another lookup', async () => {
  let calls = 0;
  const res = await request({ rpc: async () => { calls++; return business; } }, { method: 'POST' });
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.allow, 'GET, HEAD');
  assert.equal(calls, 0);
});

test('showcase SEO recovery: uppercase slugs still redirect to the canonical address', async () => {
  let recoveryCalls = 0;
  const res = await request({ appTemplate: async () => { recoveryCalls++; return appTemplate; } }, { slug: 'STUDIO' });
  assert.equal(res.statusCode, 308);
  assert.equal(res.headers.location, '/v/studio');
  assert.equal(res.headers['vercel-cdn-cache-control'], 'public, max-age=300');
  assert.equal(recoveryCalls, 0);
});

test('showcase SEO recovery: the Vercel function includes both runtime HTML files', async () => {
  const config = JSON.parse(await readFile(new URL('../../vercel.json', import.meta.url), 'utf8'));
  const pattern = config.functions['api/showcase.js'].includeFiles;
  for (const file of ['dist/app.html', 'dist/index.template.html']) {
    assert.equal(matchesGlob(file, pattern), true, `${file} must be bundled with the function`);
  }
});
