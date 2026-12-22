import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeSocialProfileUrl } from '../../src/shared/lib/socialProfiles.js';
import { getBusinessFormatError } from '../../src/shared/lib/fieldLimits.js';
import { getBusinessConstraintAlert } from '../../src/feedback/businessFieldFeedback.js';
import { buildBusinessStructuredData } from '../../src/pages/showcase/businessSeo.js';
const cases = JSON.parse(await readFile(new URL('../fixtures/social-profiles.json', import.meta.url), 'utf8'));
test('social profile contract accepts legitimate profiles and rejects arbitrary destinations', () => {
  for (const [platform, value, expected] of cases) {
    assert.equal(normalizeSocialProfileUrl(value, platform), expected, `${platform}: ${value}`);
  }
  assert.equal(normalizeSocialProfileUrl('https://instagram.com/ana\u0000', 'instagram'), null);
});
test('form and database rejections use the central field messages', () => {
  for (const platform of ['instagram', 'facebook']) {
    const key = `alerts.business_${platform}_invalid`;
    assert.equal(getBusinessFormatError({ [platform]: 'https://external.example/profile' }), key);
    assert.equal(getBusinessFormatError({ [platform]: '  ' }), null);
    assert.deepEqual(getBusinessConstraintAlert({ code: '23514', message: `new row violates check constraint "businesses_${platform}_profile_check"` }), { key });
  }
});
test('SEO uses the same canonical profiles as the Vitrine', () => {
  const schema = buildBusinessStructuredData({ name: 'Fixture', slug: 'fixture', instagram: '@instagram', facebook: 'https://facebook.com/people/Fixture/123456' });
  assert.deepEqual(schema.mainEntity.sameAs, ['https://instagram.com/instagram', 'https://facebook.com/profile.php?id=123456']);
  assert.equal(buildBusinessStructuredData({ name: 'Fixture', slug: 'fixture', instagram: 'https://external.example/profile' }).mainEntity.sameAs, undefined);
});
