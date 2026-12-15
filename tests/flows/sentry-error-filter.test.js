import { init } from '@sentry/react';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

vi.mock('@sentry/react', () => ({
  init: vi.fn(),
  browserTracingIntegration: vi.fn(),
}));

let options;

beforeAll(async () => {
  vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.invalid/1');
  vi.stubEnv('PROD', true);
  await import('../../src/instrument.js');
  [options] = init.mock.calls[0];
});

afterAll(() => vi.unstubAllEnvs());

function errorEvent(frames) {
  return { exception: { values: [{ stacktrace: { frames } }] } };
}

test('descarta erros atribuídos exclusivamente a complementos do navegador', () => {
  const event = errorEvent([
    { filename: 'chrome-extension://example/content.js' },
    { abs_path: 'moz-extension://example/script.js' },
  ]);
  expect(options.beforeSend(event)).toBeNull();
  expect(options.denyUrls).toBeUndefined();
});

test.each([
  ['script do Comvaga em assets', [{ filename: 'https://comvaga.com.br/assets/app.js' }]],
  ['script do Comvaga fora de assets', [{ filename: 'https://comvaga.com.br/service-worker.js' }]],
  ['script externo carregado via HTTPS', [{ filename: 'https://script.example.invalid/app.js' }]],
  ['pilha mista', [
    { filename: 'https://comvaga.com.br/service-worker.js' },
    { filename: 'chrome-extension://example/content.js' },
  ]],
  ['origem desconhecida e complemento do navegador na mesma pilha', [
    {},
    { filename: 'chrome-extension://example/content.js' },
  ]],
  ['caminho ausente', [{}]],
  ['nenhum arquivo na pilha', []],
])('preserva o erro quando há %s', (_label, frames) => {
  const event = errorEvent(frames);
  expect(options.beforeSend(event)).toBe(event);
});
