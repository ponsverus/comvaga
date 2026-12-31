import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { escapeHtml } from '../../supabase/functions/_shared/html.ts';
import { trimmedString } from '../../supabase/functions/_shared/text.ts';
import { requiredEnv } from '../../supabase/functions/_shared/env.ts';

test('shared HTML escaping protects interpolation and preserves ordinary text',()=>{
  assert.equal(escapeHtml(`<a title="Ana's & Pedro">`),'&lt;a title=&quot;Ana&#39;s &amp; Pedro&quot;&gt;');
  assert.equal(escapeHtml('https://fixture.invalid/?a=1&b="two"'),'https://fixture.invalid/?a=1&amp;b=&quot;two&quot;');
  assert.equal(escapeHtml('Aula — 30 minutos 😀'),'Aula — 30 minutos 😀');
  assert.equal(escapeHtml('&lt;'),'&amp;lt;');
  assert.equal(escapeHtml(''),'');
});

test('shared text normalization preserves string-only semantics',()=>{
  assert.equal(trimmedString(' \tAna Maria\n '),'Ana Maria');
  assert.equal(trimmedString('a  b'),'a  b');
  for(const value of [undefined,null,false,0,42,{},[],new String('name')])assert.equal(trimmedString(value),'');
});

test('required environment values preserve trimming and the existing error code',()=>{
  assert.equal(requiredEnv('EXAMPLE_KEY',()=> ' \tfixture-value\n'),'fixture-value');
  for(const value of [undefined,'',' \t\n'])assert.throws(()=>requiredEnv('EXAMPLE_KEY',()=>value),{message:'missing_example_key'});
});

test('default environment reader delegates to the Edge runtime without changing the variable name',async()=>{
  const source=await readFile(new URL('../../supabase/functions/_shared/env.ts',import.meta.url),'utf8');
  const names=[];
  const context={Deno:{env:{get:name=>{names.push(name);return ' fixture ';}}}};
  vm.createContext(context);
  vm.runInContext(stripTypeScriptTypes(source.replace(/^export /gm,'')),context);
  assert.equal(context.requiredEnv('Mixed_CASE'),'fixture');assert.deepEqual(names,['Mixed_CASE']);
});
