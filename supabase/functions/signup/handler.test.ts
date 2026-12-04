import assert from 'node:assert/strict';
import { createSignupHandler } from './handler.ts';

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
    process: (signup) => {
      assert.deepEqual(signup, { ...details, email: 'cadastro@example.test' });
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

Deno.test('valida a requisição e respeita a cota sem consultar a conta', async () => {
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
  assert.equal(oversized.status, 400);
  assert.equal(reservations, 0);

  const limited = await handler(request());
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'rate_limit_exceeded' });
  assert.equal(reservations, 1);
});
