import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  dismissFeedback,
  enqueueFeedback,
  getFeedbackState,
  retryFeedback,
} from '../../src/feedback/feedbackStore.js';

afterEach(() => {
  while (getFeedbackState().open) dismissFeedback();
});

function message(title, options) {
  const payload = { type: 'message', title, sequence: Symbol(title), ...options };
  enqueueFeedback(payload);
  return payload;
}

test('descarta o card obsoleto ao tentar novamente e abre o próximo aviso válido', async () => {
  let isCurrent = true;
  let calls = 0;
  let closed = 0;
  const old = message('Consulta antiga', {
    retry: { run: () => { calls += 1; }, isCurrent: () => isCurrent },
    onClose: () => { closed += 1; },
  });
  const next = message('Aviso válido');
  isCurrent = false;

  await retryFeedback(old);

  assert.equal(calls, 0);
  assert.equal(closed, 1);
  assert.equal(getFeedbackState().payload, next);
});

test('pula avisos obsoletos na fila ao fechar o card aberto', () => {
  let isCurrent = true;
  message('Aviso aberto');
  message('Seção antiga', { retry: { isCurrent: () => isCurrent } });
  const next = message('Próximo aviso válido');
  isCurrent = false;

  dismissFeedback();

  assert.equal(getFeedbackState().payload, next);
});

test('descarta um card que perde a validade durante a tentativa e ignora o resultado', async () => {
  const result = Promise.withResolvers();
  let isCurrent = true;
  const old = message('Consulta antiga', {
    retry: {
      run: () => result.promise,
      isCurrent: () => isCurrent,
      success: { title: 'Resultado antigo' },
    },
  });
  const next = message('Aviso válido');
  const attempt = retryFeedback(old);
  assert.equal(getFeedbackState().isRetrying, true);

  isCurrent = false;
  result.resolve(true);
  await attempt;

  assert.equal(getFeedbackState().payload, next);
  dismissFeedback();
  assert.equal(getFeedbackState().open, false);
});

test('mantém a fila de resultados válidos quando outro card está aberto', async () => {
  const result = Promise.withResolvers();
  const first = message('Primeira seção', {
    retry: {
      run: () => result.promise,
      isCurrent: () => true,
      success: { title: 'Primeira seção atualizada' },
    },
  });
  const attempt = retryFeedback(first);
  dismissFeedback();
  const second = message('Segunda seção');

  result.resolve(true);
  await attempt;

  assert.equal(getFeedbackState().payload, second);
  assert.equal(getFeedbackState().hasNext, false);
  dismissFeedback();
  assert.equal(getFeedbackState().payload.title, 'Primeira seção atualizada');
});
