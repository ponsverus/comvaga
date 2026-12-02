import test from 'node:test';
import assert from 'node:assert/strict';
import { HOME_PLANS } from '../../src/data/homePlans.js';
import { buildHomeStructuredData } from '../../src/utils/homeSeo.js';
import { PUBLIC_ORIGIN } from '../../src/utils/seoMetadata.js';
import {
  DEFAULT_PLAN_CODE, normalizePlanCode, getPlanFromSearch, planSignupPath,
  saveSelectedPlanIntent, getSelectedPlanIntent, clearSelectedPlanIntent,
} from '../../src/utils/plans.js';

test('planos: plano inicial profissional', () => assert.equal(DEFAULT_PLAN_CODE, 'professional'));
test('planos: normaliza maiúsculas e brancos', () => assert.equal(normalizePlanCode(' PREMIUM '), 'premium'));
test('planos: rejeita plano desconhecido', () => assert.equal(normalizePlanCode('corporativo'), null));
test('planos: aceita o parâmetro legado plano', () => assert.equal(getPlanFromSearch(new URLSearchParams('plano=essential')), 'essential'));
test('planos: dá prioridade ao parâmetro plan', () => assert.equal(getPlanFromSearch(new URLSearchParams('plan=premium&plano=essential')), 'premium'));
test('planos: mantém a escolha legada quando plan é inválido', () => assert.equal(getPlanFromSearch(new URLSearchParams('plan=unknown&plano=essential')), 'essential'));
test('planos: gera links de cadastro e ofertas da Home com plan', () => {
  const paths = HOME_PLANS.map(({ code }) => `/cadastro/profissional?plan=${code}`);
  assert.deepEqual(HOME_PLANS.map(({ code }) => planSignupPath(code)), paths);
  assert.deepEqual(buildHomeStructuredData().offers.map(({ url }) => url), paths.map((path) => PUBLIC_ORIGIN + path));
});
test('planos: sem parâmetros retorna null', () => assert.equal(getPlanFromSearch(null), null));
test('planos: tentativa de salvar escolha sem navegador retorna null', () => assert.equal(saveSelectedPlanIntent('premium'), null));
test('planos: consulta da escolha sem navegador retorna null', () => assert.equal(getSelectedPlanIntent(), null));
test('planos: sem navegador permite limpar sem erro', () => assert.doesNotThrow(() => clearSelectedPlanIntent()));
