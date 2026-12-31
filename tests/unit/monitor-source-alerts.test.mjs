import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSourceAlert} from '../../supabase/functions/monitor-protections/source-alerts.ts';
const item={rule_code:'monitor_source_failure',occurrence_id:'fixture',evidence:{monitor_source:'domain_notifications',
 initial:{failure_threshold:2,sqlstate:'P0001',first_failure_at:'2026-12-31T10:00:00Z',last_failure_at:'2026-12-31T10:30:00Z'}}};
test('source alert identifies failed supervision separately from the underlying work',()=>{
 const r=buildSourceAlert(item);assert.match(r.text,/Emails de agendamentos/);assert.match(r.text,/duas falhas/);
 assert.match(r.text,/sem comprovar falha no trabalho/);assert.doesNotMatch(r.subject+r.text,/[çÇãÃõÕ~]/);
});
test('source email payload stays frozen while evidence receives later results or recovery',()=>{
 assert.deepEqual(buildSourceAlert({...item,evidence:{...item.evidence,recovery_success_at:'2026-12-31T11:00:00Z',latest:{sqlstate:'42P01'}}}),buildSourceAlert(item));
});
test('source alert rejects unknown source and unsafe SQL error details',()=>{
 assert.throws(()=>buildSourceAlert({...item,evidence:{...item.evidence,monitor_source:'client-controlled'}}));
 assert.throws(()=>buildSourceAlert({...item,evidence:{...item.evidence,initial:{...item.evidence.initial,sqlstate:'private details'}}}));
 assert.equal(buildSourceAlert({...item,rule_code:'scheduled_routine_issue'}),null);
});
