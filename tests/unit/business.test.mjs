import { FIELD_LIMITS, exceedsFieldLimit, getBusinessFormatError, hasBusinessAnnouncementControlCharacters, limitFieldText, normalizeBusinessAddressFields } from '../../src/shared/lib/fieldLimits.js';
import { getBusinessConstraintAlert, getBusinessTextLimitError } from '../../src/feedback/businessFieldFeedback.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServicePagesByProfessional, flattenServicePages, mapShowcaseServiceRow } from '../../src/entities/service/servicePages.js';
import { businessGroupContext, pendingBusinessGroup, resolveBusinessGroup } from '../../src/entities/business/businessGroupResolution.js';
import { normalizeSeoText, buildBusinessSeo } from '../../src/shared/lib/seo/businessSeoRules.js';
import { publicHomeReviewsSnapshot } from '../../src/pages/home/publicHomeReviews.js';
import {
  mapPublicBusinessProfile,
  publicBusinessSnapshot,
  readPublicBusinessSnapshot,
} from '../../src/pages/showcase/publicBusinessPage.js';
import { buildBusinessStructuredData } from '../../src/pages/showcase/businessSeo.js';

const businessNumberLabel = 'Número';

test('entregas: concatena blocos em ordem crescente', () => {
  const rows = flattenServicePages({ x: { pages: { 2: [{ id: 'segundo' }], 1: [{ id: 'primeiro' }] } } });
  assert.deepEqual(rows.map(x => x.id), ['primeiro', 'segundo']);
});
test('entregas: remove IDs repetidos entre profissionais', () => {
  assert.deepEqual(flattenServicePages({ a: { pages: { 1: [{ id: 1 }] } }, b: { pages: { 1: [{ id: 1 }, { id: 2 }] } } }).map(x => x.id), [1, 2]);
});
test('entregas: ignora sem id', () => assert.deepEqual(flattenServicePages({ a: { pages: { 1: [{ name: 'sem id' }] } } }), []));
test('vitrine entregas: preserva total_count ao montar páginas iniciais', () => {
  const dbRow = {
    id: 's1', business_id: 'b1', professional_id: 'p1', name: 'Corte',
    duration_minutes: 30, price: 50, offer_price: null, effective_price: 50, is_active: true, total_count: 5,
  };
  const mapped = [mapShowcaseServiceRow(dbRow)];
  const pagesByProf = buildServicePagesByProfessional(mapped, ['p1']);
  assert.equal(pagesByProf.p1.totalCount, 5);
  assert.equal(pagesByProf.p1.pages[0].length, 1);
  assert.equal(pagesByProf.p1.pages[0][0].total_count, undefined);
  assert.equal(Object.hasOwn(mapShowcaseServiceRow(dbRow, { includeTotalCount: false }), 'total_count'), false);
});
test('grupo: usa categoria base quando tipo ausente', () => assert.equal(businessGroupContext('', null, 'n1').group, 'services'));
test('grupo: reconhece o código de consultas no perfil público', () => {
  assert.equal(businessGroupContext('Psicologia', 'consultations', 'n1').group, 'consultations');
});
test('grupo: desconhecido permanece aguardando resposta', () => assert.equal(pendingBusinessGroup(businessGroupContext('Outro', 'invalido', 'n2')).status, 'loading'));
test('grupo: conserva grupo anterior somente com chave igual', () => {
  const ctx = businessGroupContext('Trabalho', null, 'n1');
  assert.equal(pendingBusinessGroup(ctx, { key: ctx.key, group: 'classes' }).group, 'classes');
  assert.equal(pendingBusinessGroup(ctx, { key: 'outro', group: 'classes' }).group, null);
});
test('grupo: resolve com callback sem grupo informado', async () => {
  const ctx = businessGroupContext('Barbearia', null, 'n1');
  const result = await resolveBusinessGroup(ctx, async () => 'services');
  assert.equal(result.group, 'services');
  assert.equal(result.status, 'ready');
});
test('grupo: recusa os códigos anteriores do banco e do HTML da vitrine', async () => {
  const context = businessGroupContext('Personal', null, 'n1');
  for (const previous of ['servs', 'consultas', 'aulas']) {
    await assert.rejects(resolveBusinessGroup(context, async () => previous), /desconhecido/);
    const profile = { slug: 'teste', business_group: previous };
    const document = {
      getElementById: () => ({
        getAttribute: () => 'application/json',
        textContent: JSON.stringify(profile),
      }),
    };
    assert.equal(mapPublicBusinessProfile(profile).business_group, null);
    assert.equal(readPublicBusinessSnapshot(document, '/v/teste'), null);
  }
});
test('grupo: recusa grupo externo desconhecido', async () => {
  await assert.rejects(resolveBusinessGroup(businessGroupContext('Outro', null, 'n1'), async () => 'inventado'), /desconhecido/);
});
test('SEO: compacta caracteres em branco', () => assert.equal(normalizeSeoText(' A\n  B \t C '), 'A B C'));
test('SEO: usa nome comercial', () => assert.match(buildBusinessSeo({ name: 'Studio X', business_type: 'barbearia', city: 'Campinas' }).title, /Studio X/));
test('SEO: limita tamanho', () => {
  const { title, description } = buildBusinessSeo({ name: 'A'.repeat(120), about: 'B'.repeat(200) });
  assert.ok(Array.from(title).length <= FIELD_LIMITS.businesses_meta_title);
  assert.ok(Array.from(description).length <= FIELD_LIMITS.businesses_meta_description);
  assert.ok(description.startsWith('B'));
});
test('Vitrine pública: os dados iniciais e os dados da consulta usam as mesmas chaves', () => {
  const result = mapPublicBusinessProfile({
    slug: 'teste',
    name: 'Teste',
    business_group: 'classes',
    formatted_address: 'Rua A, 10 - Centro, Campinas, SP',
    neighborhood: 'Centro',
    about: 'Atendimento personalizado.',
    street: 'Rua A',
    number: '10',
    city: 'Campinas',
    state: 'SP',
    seo_services: [{ name: 'Corte', is_active: true }],
    preview_professionals: [{
      id: 'p1',
      name: 'Ana',
      status_key: 'OPEN',
      availability: [{ day_of_week: 1, is_active: true, start_time: '09:00', end_time: '18:00' }],
    }],
  });
  const snapshot = publicBusinessSnapshot({ ...result, neighborhood: 'Legacy standalone field' });
  const document = {
    getElementById: () => ({
      getAttribute: () => 'application/json',
      textContent: JSON.stringify(snapshot),
    }),
  };

  assert.deepEqual(readPublicBusinessSnapshot(document, '/v/teste'), snapshot);
  assert.equal(snapshot.business_group, 'classes');
  assert.equal(snapshot.name, result.name);
  assert.equal(snapshot.formatted_address, result.formatted_address);
  assert.ok(snapshot.formatted_address.includes('Centro'));
  assert.equal(Object.hasOwn(result, 'neighborhood'), false);
  assert.equal(Object.hasOwn(snapshot, 'neighborhood'), false);
  assert.equal(snapshot.preview_professionals[0].availability[0].start_time, '09:00');
  assert.deepEqual(snapshot.seo_services, [{ name: 'Corte', is_active: true }]);

  const schema = buildBusinessStructuredData(snapshot);
  assert.equal(schema.mainEntity['@type'], 'LocalBusiness');
  assert.equal(schema.mainEntity.description, result.about);
  assert.equal(schema.mainEntity.address.streetAddress, 'Rua A, 10');
});
test('reviews da Home: rejeita contagem incoerente', () => assert.throws(() => publicHomeReviewsSnapshot({ items: [{ id: 1 }], rating_count: 0 }), /Invalid/));
test('reviews da Home: limita a 12 e prepara rating', () => {
  const snap = publicHomeReviewsSnapshot({ items: Array.from({ length: 13 }, (_, i) => ({ id: i, public_name: 'Ana', rating: 5, comment: 'Ótimo' })), rating_count: 13, rating_value: 4.5 }, 'https://teste.supabase.co');
  assert.equal(snap.items.length, 12);
  assert.equal(snap.hasMore, true);
  assert.deepEqual(snap.rating, { count: 13, value: 4.5 });
  assert.deepEqual(snap.items[0].users, { name: 'Ana' });
  assert.equal(snap.items[0].rating, 5);
  assert.equal(snap.items[0].comment, 'Ótimo');
});

test('limites de texto contam caracteres como o PostgreSQL', () => {
  const name = '😀'.repeat(FIELD_LIMITS.businesses_name);
  assert.equal(exceedsFieldLimit(name, FIELD_LIMITS.businesses_name), false);
  assert.deepEqual(getBusinessTextLimitError({ name: ` ${name} ` }), null);
  assert.deepEqual(getBusinessTextLimitError({ name: `${name}A` }), {
    field: 'Nome do negócio',
    limit: FIELD_LIMITS.businesses_name,
  });
  assert.equal(limitFieldText('a😀b', 2), 'a😀');
});

test('valida o formato comercial e normaliza CEP e UF para salvar os dados', () => {
  const values = { zip_code: '12345-678', state: 'mg', slug: 'loja-central' };
  assert.equal(getBusinessFormatError(values), null);
  assert.deepEqual(normalizeBusinessAddressFields(values), { zip_code: '12345678', state: 'MG' });
  assert.equal(getBusinessFormatError({ zip_code: '12345x678' }), 'alerts.business_zip_invalid');
  assert.equal(getBusinessFormatError({ state: 'XX' }), 'alerts.business_state_invalid');
  assert.equal(getBusinessFormatError({ slug: 'ab' }), 'signupProfessional.business_slug_invalid');
  assert.equal(getBusinessFormatError({ slug: 'a'.repeat(80) }), null);
  assert.equal(getBusinessFormatError({ slug: 'a'.repeat(81) }), 'signupProfessional.business_slug_invalid');
});

test('limita o campo de número e os campos de redes sociais sem perder os formatos usados pelo negócio', () => {
  assert.equal(getBusinessTextLimitError({ number: 'S/N', instagram: '@comvaga', facebook: 'https://facebook.com/comvaga' }), null);
  assert.equal(getBusinessTextLimitError({ number: 'a'.repeat(21) }).field, businessNumberLabel);
  assert.equal(getBusinessTextLimitError({ instagram: 'a'.repeat(501) }).field, 'Instagram');
  assert.equal(getBusinessTextLimitError({ facebook: 'a'.repeat(501) }).field, 'Facebook');
});

test('reutiliza os avisos específicos dos limites e formatos de negócios', () => {
  const rejection = (name) => ({
    code: '23514',
    message: `new row for relation "businesses" violates check constraint "${name}"`,
  });
  assert.deepEqual(getBusinessConstraintAlert(rejection('businesses_zip_code_format_check')), { key: 'alerts.business_zip_invalid' });
  assert.deepEqual(getBusinessConstraintAlert(rejection('businesses_state_code_check')), { key: 'alerts.business_state_invalid' });
  assert.deepEqual(getBusinessConstraintAlert(rejection('businesses_announcement_length_check')), { key: 'alerts.business_announcement_invalid' });
  assert.deepEqual(getBusinessConstraintAlert(rejection('businesses_number_max_length')), {
    key: 'alerts.text_too_long',
    params: { field: businessNumberLabel, limit: FIELD_LIMITS.businesses_number },
  });
  assert.equal(getBusinessConstraintAlert(rejection('unknown_constraint')), null);
  assert.equal(getBusinessConstraintAlert({ ...rejection('businesses_zip_code_format_check'), code: '42501' }), null);
});

test('detecta caracteres Tab no anúncio e aceita sinais de escrita e acentos', () => {
  assert.equal(hasBusinessAnnouncementControlCharacters('OFERTA\tHOJE'), true);
  assert.equal(hasBusinessAnnouncementControlCharacters('OFERTA: SÓ HOJE!'), false);
});
