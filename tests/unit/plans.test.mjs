import test from 'node:test';
import assert from 'node:assert/strict';
import { HOME_PLANS } from '../../src/pages/home/homePlans.js';
import { buildHomeStructuredData } from '../../src/pages/home/homeSeo.js';
import { PUBLIC_ORIGIN } from '../../src/shared/lib/seo/seoMetadata.js';
import {
  DEFAULT_PLAN_CODE, normalizePlanCode, getPlanFromSearch, planSignupPath,
  saveSelectedPlanIntent, getSelectedPlanIntent, clearSelectedPlanIntent,
} from '../../src/shared/lib/planSelection.js';

test('planos: plano inicial profissional', () => assert.equal(DEFAULT_PLAN_CODE, 'professional'));
test('planos: normaliza maiúsculas e brancos', () => assert.equal(normalizePlanCode(' PREMIUM '), 'premium'));
test('planos: rejeita plano desconhecido', () => assert.equal(normalizePlanCode('corporativo'), null));
test('planos: ignora o parâmetro antigo plano', () => {
  assert.equal(getPlanFromSearch(new URLSearchParams('plano=essential')), null);
  assert.equal(getPlanFromSearch(new URLSearchParams('plan=unknown&plano=essential')), null);
});
test('planos: seleciona os três planos pelo parâmetro plan', () => {
  for (const { code } of HOME_PLANS) {
    assert.equal(getPlanFromSearch(new URLSearchParams({ plan: code })), code);
  }
});
test('planos: gera links de cadastro e ofertas da Home com plan', () => {
  const paths = HOME_PLANS.map(({ code }) => `/cadastro/profissional?plan=${code}`);
  assert.deepEqual(HOME_PLANS.map(({ code }) => planSignupPath(code)), paths);
  assert.deepEqual(buildHomeStructuredData().offers.map(({ url }) => url), paths.map((path) => PUBLIC_ORIGIN + path));
});
test('plans: public catalog and structured offers use the new Premium price', () => {
  assert.deepEqual(HOME_PLANS.map(({ code, priceCents }) => [code, priceCents]), [
    ['essential', 6999], ['professional', 6999], ['premium', 14999],
  ]);
  assert.equal(buildHomeStructuredData().offers[2].price, '149.99');
});
test('planos: sem parâmetros retorna null', () => assert.equal(getPlanFromSearch(null), null));
test('planos: tentativa de salvar escolha sem navegador retorna null', () => assert.equal(saveSelectedPlanIntent('premium'), null));
test('planos: consulta da escolha sem navegador retorna null', () => assert.equal(getSelectedPlanIntent(), null));
test('planos: sem navegador permite limpar sem erro', () => assert.doesNotThrow(() => clearSelectedPlanIntent()));
