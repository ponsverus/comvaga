import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ptBR } from '../../src/feedback/messages/ptBR.js';
import {
  dismissFeedback,
  enqueueFeedback,
  getFeedbackState,
  navigateFeedback,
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

test('mantém uma única página por falha repetida e acrescenta a recuperação', async () => {
  const saved = message('Salvo');
  const recurringFailure = { title: 'Atualização pendente', body: 'Ainda não foi possível atualizar.' };
  let result = false;
  let calls = 0;
  message('Atualização pendente', {
    sequence: saved.sequence,
    body: 'Houve um erro ao atualizar.',
    retry: {
      run: () => { calls += 1; return result; },
      failure: () => recurringFailure,
      success: { title: 'Dados atualizados' },
    },
  });

  navigateFeedback('next');
  assert.equal(getFeedbackState().payload.body, 'Houve um erro ao atualizar.');
  await retryFeedback(getFeedbackState().payload);
  navigateFeedback('next');
  const failurePage = getFeedbackState().payload;
  assert.equal(failurePage.body, recurringFailure.body);
  assert.equal(getFeedbackState().hasNext, false);

  const duplicate = Promise.withResolvers();
  result = duplicate.promise;
  const attempt = retryFeedback(failurePage);
  assert.equal(getFeedbackState().isRetrying, true);
  await retryFeedback(failurePage);
  assert.equal(calls, 2);
  duplicate.resolve(false);
  await attempt;

  assert.equal(getFeedbackState().payload, failurePage);
  assert.equal(getFeedbackState().hasNext, false);
  assert.equal(getFeedbackState().isRetrying, false);

  result = true;
  await retryFeedback(failurePage);
  assert.equal(getFeedbackState().hasNext, true);
  navigateFeedback('next');
  assert.equal(getFeedbackState().payload.title, 'Dados atualizados');
  navigateFeedback('previous');
  assert.equal(getFeedbackState().payload, failurePage);
  navigateFeedback('previous');
  assert.equal(getFeedbackState().payload.body, 'Houve um erro ao atualizar.');
  navigateFeedback('previous');
  assert.equal(getFeedbackState().payload, saved);
});

test('acrescenta a falha quando a nova tentativa muda os dados pendentes', async () => {
  const initial = message('Atualização pendente', {
    body: 'Ainda não foi possível atualizar os agendamentos e os indicadores.',
    retry: {
      run: () => false,
      failure: () => ({ body: 'Ainda não foi possível atualizar os indicadores.' }),
    },
  });
  await retryFeedback(initial);
  assert.equal(getFeedbackState().hasNext, true);
  navigateFeedback('next');
  assert.equal(getFeedbackState().payload.body, 'Ainda não foi possível atualizar os indicadores.');
  assert.equal(getFeedbackState().hasNext, false);
});

test('exibe a mesma falha em outro card quando a tentativa termina depois do fechamento', async () => {
  const result = Promise.withResolvers();
  const failure = { title: 'Atualização pendente', body: 'Ainda não foi possível atualizar.' };
  const first = message(failure.title, {
    body: failure.body,
    retry: { run: () => result.promise, failure: () => failure },
  });
  const attempt = retryFeedback(first);
  dismissFeedback();

  const second = message(failure.title, { body: failure.body });
  result.resolve(false);
  await attempt;

  assert.equal(getFeedbackState().payload, second);
  assert.equal(getFeedbackState().hasNext, false);
  dismissFeedback();
  assert.equal(getFeedbackState().payload.sequence, first.sequence);
  assert.equal(getFeedbackState().payload.body, failure.body);
  assert.equal(getFeedbackState().isRetrying, false);
});

for (const success of [undefined, { title: 'Dados atualizados' }]) {
  test(`retorno ausente mantém a recuperação disponível (${success ? 'com aviso de sucesso' : 'sem aviso de sucesso'})`, async () => {
    let result;
    const original = message('Erro ao consultar', {
      retry: { run: () => result, success },
    });

    await retryFeedback(original);
    assert.equal(getFeedbackState().open, true);
    assert.equal(getFeedbackState().hasNext, true);
    navigateFeedback('next');
    const warning = getFeedbackState().payload;
    assert.equal(warning.title, ptBR.alerts.refresh_unconfirmed.title);
    assert.equal(warning.body, ptBR.alerts.refresh_unconfirmed.body);
    assert.equal(getFeedbackState().isRetrying, false);

    await retryFeedback(warning);
    assert.equal(getFeedbackState().payload, warning);
    assert.equal(getFeedbackState().hasNext, false);

    result = true;
    await retryFeedback(warning);
    if (success) {
      navigateFeedback('next');
      assert.equal(getFeedbackState().payload.title, success.title);
    } else {
      assert.equal(getFeedbackState().open, false);
    }
  });
}
