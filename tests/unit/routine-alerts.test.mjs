import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRoutineAlert} from '../../supabase/functions/monitor-protections/routine-alerts.ts';
const item=issue=>({rule_code:'scheduled_routine_issue',occurrence_id:'case',evidence:{routine_name:'appointments',initial:{issue,display_name:'Rotina de agendamentos',failure_threshold:2,observed_failures:2,max_success_seconds:2700,max_run_seconds:120}}});
for(const reason of ['consecutive_failures','run_unconfirmed','success_overdue','work_overdue','job_missing','job_disabled','job_ambiguous','history_disabled']){
 test(`routine alert ${reason} is safe and stable across subsequent observations`,()=>{
  const source=item(reason),email=buildRoutineAlert(source);assert(email);
  assert.doesNotMatch(email.subject+email.text,/[çÇãÃõÕ~]/);
  assert.deepEqual(buildRoutineAlert({...source,evidence:{...source.evidence,latest:{issue:'other'},recovery_success_at:'2026-12-28T10:15:00Z'}}),email);
 });
}
test('routine formatter rejects invalid policies and handles only its own signal',()=>{
 assert.equal(buildRoutineAlert({...item('job_missing'),rule_code:'other'}),null);
 for(const invalid of [item('unknown'),{...item('job_missing'),evidence:{}},
  {...item('job_missing'),evidence:{...item('job_missing').evidence,routine_name:'../invalid'}}]){
  assert.throws(()=>buildRoutineAlert(invalid));
 }
});
