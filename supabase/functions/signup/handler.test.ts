import assert from 'node:assert/strict';
import { createSignupHandler } from './handler.ts';
import { FIELD_LIMITS } from '../../../src/shared/lib/fieldLimits.js';

const details = {
  accountType: 'professional',
  name: 'Pessoa Exemplo',
  email: 'CADASTRO@example.test',
  password: 'senha-de-teste',
  selectedPlan: 'premium',
};

function request(overrides = {}) {
  return new Request('http://localhost/functions/v1/signup', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '192.0.2.3' },
    body: JSON.stringify({ ...details, ...overrides }),
  });
}

Deno.test('responde antes de processar a conta e envia ao servidor apenas os campos previstos', async () => {
  const job = Promise.withResolvers<void>();
  let task: Promise<void> | undefined;
  const handler = createSignupHandler({
    reserve: (email, ip) => {
      assert.equal(email, 'cadastro@example.test');
      assert.equal(ip, '192.0.2.3');
      return Promise.resolve('reserved');
    },
    process: (signup, ip) => {
      assert.deepEqual(signup, { ...details, email: 'cadastro@example.test' });
      assert.equal(ip, '192.0.2.3');
      return job.promise;
    },
    waitUntil: (queued) => { task = queued; },
  });

  const response = await handler(request({ role: 'service_role', email_confirm: true }));
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { accepted: true });
  assert.ok(task);
  job.resolve();
  await task;
});

Deno.test('usa a mesma resposta durante a espera de um novo envio de e-mail', async () => {
  const handler = createSignupHandler({
    reserve: () => Promise.resolve('cooldown'),
    process: () => { throw new Error('duplicate email delivery'); },
    waitUntil: () => { throw new Error('unexpected background task'); },
  });

  const response = await handler(request());
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { accepted: true });
});

Deno.test('checa o pedido e respeita a cota sem consultar a conta', async () => {
  let reservations = 0;
  const handler = createSignupHandler({
    reserve: () => {
      reservations += 1;
      return Promise.resolve('rate_limit_exceeded');
    },
    process: () => { throw new Error('request should not be processed'); },
    waitUntil: () => { throw new Error('unexpected background task'); },
  });

  const invalid = await handler(request({ accountType: 'service_role' }));
  assert.equal(invalid.status, 400);
  const oversized = await handler(request({ name: 'x'.repeat(4096) }));
  assert.equal(oversized.status, 413);
  assert.deepEqual(await oversized.json(), { error: 'signup_request_too_large' });

  const maxName = 'á'.repeat(FIELD_LIMITS.users_name);
  const longName = await handler(request({ name: maxName + 'a' }));
  assert.equal(longName.status, 400);
  assert.deepEqual(await longName.json(), { error: 'name_too_long' });
  assert.equal(reservations, 0);

  const limited = await handler(request({ name: maxName }));
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'rate_limit_exceeded' });
  assert.equal(reservations, 1);
});

Deno.test('aceita 4.096 bytes e recusa 4.097 bytes antes de reservar o cadastro', async () => {
  const handler = createSignupHandler({
    reserve: () => Promise.resolve('cooldown'),
    process: () => { throw new Error('unexpected account creation'); },
    waitUntil: () => { throw new Error('unexpected background task'); },
  });
  const payload = JSON.stringify(details);
  const remaining = 4096 - new TextEncoder().encode(payload).byteLength;
  const atLimit = payload + ' '.repeat(remaining);
  const send = (body: string) => handler(new Request('http://localhost/functions/v1/signup', {
    method: 'POST',
    body,
  }));
  assert.equal((await send(atLimit)).status, 202);
  assert.equal((await send(atLimit + ' ')).status, 413);
});
