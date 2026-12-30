CREATE TABLE private.database_task_progress (
 task_name text PRIMARY KEY CHECK(task_name IN ('appointments','cleanup')),
 running boolean NOT NULL DEFAULT false,
 phase integer NOT NULL DEFAULT 0,
 cutoff_at timestamptz,
 started_at timestamptz,
 completed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 processed bigint NOT NULL DEFAULT 0
);
ALTER TABLE private.database_task_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.database_task_progress FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE private.database_task_progress IS 'Bounded continuation state for appointment maintenance and daily retention. Does not duplicate cron schedules or execution history. Each slice commits its work and cursor in one transaction.';
COMMENT ON COLUMN private.database_task_progress.task_name IS 'Stable work family, independent of the numeric cron job ID.';
COMMENT ON COLUMN private.database_task_progress.running IS 'Whether unfinished slices remain eligible for the continuation scheduler.';
COMMENT ON COLUMN private.database_task_progress.phase IS 'Next bounded work phase. A full batch retains the same phase; exhausted phases advance.';
COMMENT ON COLUMN private.database_task_progress.cutoff_at IS 'Frozen cycle observation time used to keep retention cutoffs stable across continuations.';
COMMENT ON COLUMN private.database_task_progress.started_at IS 'Beginning of the current or latest logical pass, not the most recent scheduler invocation.';
COMMENT ON COLUMN private.database_task_progress.completed_at IS 'Confirmed end of all phases in the latest completed pass.';
COMMENT ON COLUMN private.database_task_progress.updated_at IS 'Last committed slice checkpoint. Failed transactions leave the previous checkpoint intact.';
COMMENT ON COLUMN private.database_task_progress.processed IS 'Rows acted on during the current pass, for operational evidence; not an authoritative business aggregate.';
INSERT INTO private.database_task_progress(task_name) VALUES('appointments'),('cleanup');
CREATE OR REPLACE FUNCTION public.auto_complete_appointments()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '10s'
AS $function$
declare
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_time time := (now() at time zone 'America/Sao_Paulo')::time;
begin
  with candidates as materialized (
    select a.id from public.appointments a
    where a.status='scheduled' and (a.date<v_today or (a.date=v_today and a.end_time<=v_time))
    order by a.date,a.end_time,a.id limit 100 for update skip locked
  )
  update public.appointments a
  set
    status = 'completed',
    completed_at = now(),
    final_price = coalesce(
      a.final_price,
      case
        when e.offer_price is not null
             and e.offer_price > 0
             and e.offer_price < e.price
          then e.offer_price
        else e.price
      end
    )
  from public.services e
  where a.id in (select id from candidates) and a.service_id = e.id
    and a.status <> all (array['completed'::text, 'canceled_by_client'::text, 'canceled_by_professional'::text])
    and (
      a.date < v_today
      or (a.date = v_today and a.end_time <= v_time)
    );
end;
$function$
;
COMMENT ON FUNCTION public.auto_complete_appointments() IS 'Completes at most 100 eligible appointments per call using SKIP LOCKED. Keeps existing pricing, event audit and synchronous summary triggers. Further eligible work remains for a committed continuation.';
CREATE OR REPLACE FUNCTION public.fn_reconcile_notification_logs()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '10s'
AS $function$
declare
  pending_log record;
begin
  with batch as materialized (select id from private.notification_deliveries where status in ('pending','sending') order by created_at limit 200)
  update private.notification_deliveries
    set status='error',claim_token=null,last_error='notification_delivery_unconfirmed',
        next_attempt_at=clock_timestamp()
    where id in (select id from batch) and exists (select 1 from public.notifications_logs legacy where legacy.id=notification_log_id and not legacy.recovery_enabled)
      and status in ('pending','sending')
      and coalesce(last_attempt_at,created_at) < clock_timestamp()-interval '2 minutes';
  for pending_log in
    select nl.id from public.notifications_logs nl
    where not nl.recovery_enabled and (nl.status='pending' or (nl.status='sent' and nl.event='reminder_30min' and exists (
      select 1 from public.appointments a where a.id=nl.appointment_id and a.reminder_sent=false
    ))) and exists (select 1 from private.notification_deliveries d where d.notification_log_id=nl.id)
  LIMIT 200
  loop
    perform private.reconcile_notification_dispatch(pending_log.id);
  end loop;

  with responses as materialized (
    select nl.id, nl.appointment_id, nl.event, r.created,
      case
        when r.timed_out is false
          and r.error_msg is null
          and r.status_code between 200 and 299
          and pg_input_is_valid(coalesce(r.content, ''), 'jsonb')
        then coalesce(r.content::jsonb -> 'provider_accepted' = 'true'::jsonb, false)
        else false
      end as accepted,
      left(coalesce(nullif(r.error_msg, ''),
        case
          when r.timed_out is true then 'pg_net timeout'
          when r.status_code between 200 and 299 then 'provider_acceptance_not_confirmed'
          when r.status_code is not null then 'http_status:' || r.status_code::text
          else 'failed to invoke edge function'
        end), 1000) as failure
    from public.notifications_logs nl
    join net._http_response r on r.id = nl.request_id
    where not nl.recovery_enabled and not exists (select 1 from private.notification_deliveries d where d.notification_log_id=nl.id)
      and (nl.status = 'pending'
       or (
         nl.status = 'sent'
         and nl.event = 'reminder_30min'
         and exists (
           select 1 from public.appointments a
           where a.id = nl.appointment_id and a.reminder_sent = false
         )
       ))
    LIMIT 200
  ), reconciled as (
    update public.notifications_logs nl
    set status = case when r.accepted then 'sent' else 'error' end,
        sent_at = case when r.accepted then coalesce(nl.sent_at, r.created) else nl.sent_at end,
        error_msg = case when r.accepted then null else r.failure end
    from responses r
    where nl.id = r.id
      and nl.status = 'pending'
  )
  update public.appointments a
  set reminder_sent = true
  from responses r
  where r.appointment_id = a.id
    and r.event = 'reminder_30min'
    and r.accepted
    and a.reminder_sent = false;

  with batch as materialized (select id from public.notifications_logs where not recovery_enabled and status='pending' order by created_at limit 200)
  update public.notifications_logs nl
  set status = 'error',
      error_msg = 'no pg_net response after 30 minutes'
  where nl.id in (select id from batch) and not nl.recovery_enabled and nl.status = 'pending'
    and not exists (select 1 from private.notification_deliveries d where d.notification_log_id=nl.id)
    and nl.request_id is not null
    and nl.created_at < now() - interval '30 minutes'
    and not exists (
      select 1
      from net._http_response r
      where r.id = nl.request_id
    );

  with batch as materialized (select id from public.notifications_logs where not recovery_enabled and status='pending' order by created_at limit 200)
  update public.notifications_logs nl
  set status = 'error',
      error_msg = 'legacy pending item without request_id for automatic reconciliation'
  where nl.id in (select id from batch) and not nl.recovery_enabled and nl.status = 'pending'
    and not exists (select 1 from private.notification_deliveries d where d.notification_log_id=nl.id)
    and nl.request_id is null
    and nl.created_at < now() - interval '6 hours';
  perform private.refresh_notification_recovery();
end;
$function$
;
COMMENT ON FUNCTION public.fn_reconcile_notification_logs() IS 'Bounded reconciliation of legacy-only notification records, preserving provider-acceptance checks and uncertainty semantics. Current recovery-enabled notifications keep their dedicated worker.';
CREATE OR REPLACE FUNCTION private.enqueue_appointment_reminder_batch(p_limit integer DEFAULT 100)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '10s'
AS $function$
DECLARE
  appointment record;
  processed integer:=0;
  window_start timestamp:=(now() AT TIME ZONE 'America/Sao_Paulo')+interval '15 minutes';
  window_end timestamp:=(now() AT TIME ZONE 'America/Sao_Paulo')+interval '35 minutes';
BEGIN
  FOR appointment IN
    SELECT a.id FROM public.appointments a
    WHERE a.status='scheduled' AND a.reminder_sent=false
      AND a.date BETWEEN window_start::date AND window_end::date
      AND (a.date>window_start::date OR a.start_time>=window_start::time)
      AND (a.date<window_end::date OR a.start_time<=window_end::time)
      AND NOT EXISTS (
        SELECT 1 FROM public.notifications_logs n WHERE n.appointment_id=a.id AND n.event='reminder_30min'
          AND (n.status IN ('pending','sent','skipped') OR n.recovery_enabled OR n.retry_stopped_at IS NOT NULL)
          AND (n.scheduled_date IS NULL OR (n.scheduled_date=a.date AND n.scheduled_start_time=a.start_time))
      )
  ORDER BY a.date,a.start_time,a.id LIMIT least(greatest(p_limit,1),100)
  LOOP
    processed:=processed+1;
    PERFORM private.enqueue_notification(appointment.id,'reminder_30min',jsonb_build_object('id',appointment.id,'status','reminder_30min'));
  END LOOP;
  RETURN processed;
END;
$function$
;
REVOKE ALL ON FUNCTION private.enqueue_appointment_reminder_batch(integer) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.enqueue_appointment_reminder_batch(integer) IS 'Enqueues at most 100 eligible reminder identities. Existing recovery-enabled or stopped identities are never re-enqueued by this producer.';
CREATE OR REPLACE FUNCTION public.send_appointment_reminders() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT private.enqueue_appointment_reminder_batch(100)$$;
COMMENT ON FUNCTION public.send_appointment_reminders() IS 'Compatibility entrypoint for one bounded reminder enqueue slice; durable log identities prevent duplicate deliveries.';
CREATE FUNCTION private.cleanup_retention_batch(p_phase integer,p_cutoff timestamptz) RETURNS integer
 LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n integer;
BEGIN
 CASE p_phase
 WHEN 0 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM private.billing_overdue_cycles t WHERE status='completed' AND completed_at<p_cutoff-interval '30 days' AND NOT EXISTS(SELECT 1 FROM private.monitor_occurrences m WHERE m.case_key='billing_overdue_cycle:'||t.id::text AND m.status='open') ORDER BY completed_at LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM private.billing_overdue_cycles t USING batch WHERE t.ctid=batch.ctid;
 WHEN 1 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM private.storage_worker_runs t WHERE dispatched_at<p_cutoff-interval '30 days' ORDER BY dispatched_at LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM private.storage_worker_runs t USING batch WHERE t.ctid=batch.ctid;
 WHEN 2 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM public.storage_delete_queue t WHERE status IN ('succeeded','skipped') AND finished_at<p_cutoff-interval '30 days' ORDER BY finished_at LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM public.storage_delete_queue t USING batch WHERE t.ctid=batch.ctid;
 WHEN 3 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM public.notifications_logs t WHERE created_at<p_cutoff-interval '60 days' ORDER BY created_at LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM public.notifications_logs t USING batch WHERE t.ctid=batch.ctid;
 WHEN 4 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM private.signup_confirmation_jobs t WHERE status IN ('accepted','canceled','dead_letter') AND finished_at<p_cutoff-interval '30 days' ORDER BY finished_at LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM private.signup_confirmation_jobs t USING batch WHERE t.ctid=batch.ctid;
 WHEN 5 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM public.auth_email_logs t WHERE created_at<p_cutoff-interval '90 days' ORDER BY created_at LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM public.auth_email_logs t USING batch WHERE t.ctid=batch.ctid;
 WHEN 6 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM private.partner_request_controls t WHERE updated_at<p_cutoff-interval '30 days' ORDER BY updated_at LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM private.partner_request_controls t USING batch WHERE t.ctid=batch.ctid;
 WHEN 7 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM private.username_holds t WHERE hold_until<=p_cutoff ORDER BY hold_until LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM private.username_holds t USING batch WHERE t.ctid=batch.ctid;
 WHEN 8 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM private.rate_limits t WHERE window_start<p_cutoff-interval '2 days' ORDER BY window_start LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM private.rate_limits t USING batch WHERE t.ctid=batch.ctid;
 WHEN 9 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM private.billing_worker_runs t WHERE dispatched_at<p_cutoff-interval '90 days' ORDER BY dispatched_at LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM private.billing_worker_runs t USING batch WHERE t.ctid=batch.ctid;
 WHEN 10 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM private.gallery_upload_slots t WHERE expires_at<=p_cutoff ORDER BY expires_at LIMIT 200 FOR UPDATE SKIP LOCKED), expired AS (DELETE FROM private.gallery_upload_slots t USING batch WHERE t.ctid=batch.ctid RETURNING t.business_id,t.id), queued AS (INSERT INTO public.storage_delete_queue(bucket,path) SELECT 'galleries',business_id::text||'/'||id::text||'.webp' FROM expired ON CONFLICT(bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING RETURNING 1) SELECT count(*) INTO n FROM expired; RETURN n;
 WHEN 11 THEN WITH batch AS MATERIALIZED (SELECT t.ctid FROM private.gallery_upload_slots t WHERE expires_at IS NULL AND quota_date<(p_cutoff AT TIME ZONE 'America/Sao_Paulo')::date-1 ORDER BY quota_date LIMIT 200 FOR UPDATE SKIP LOCKED) DELETE FROM private.gallery_upload_slots t USING batch WHERE t.ctid=batch.ctid;
 ELSE RAISE EXCEPTION 'invalid_cleanup_phase'; END CASE;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION private.cleanup_retention_batch(integer,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.cleanup_retention_batch(integer,timestamptz) IS 'Deletes at most 200 eligible source rows in one retention family using stable cutoffs and SKIP LOCKED. Expired gallery reservations and deletion queue insertion remain atomic. No failed or uncertain Storage item is purged.';
CREATE FUNCTION private.run_database_task_slice(p_task text,p_start boolean DEFAULT false) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s private.database_task_progress; n integer:=0; more boolean:=false; next_phase integer;
BEGIN
 IF p_task NOT IN ('appointments','cleanup') THEN RAISE EXCEPTION 'invalid_database_task'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('database-task:'||p_task,0)) THEN RETURN NULL; END IF;
 SELECT * INTO s FROM private.database_task_progress WHERE task_name=p_task FOR UPDATE;
 IF NOT s.running THEN
  IF NOT p_start THEN RETURN NULL; END IF;
  UPDATE private.database_task_progress SET running=true,phase=0,cutoff_at=clock_timestamp(),started_at=clock_timestamp(),updated_at=clock_timestamp(),processed=0 WHERE task_name=p_task RETURNING * INTO s;
 END IF;
 IF p_task='cleanup' THEN
  n:=private.cleanup_retention_batch(s.phase,s.cutoff_at);more:=n=200;
 ELSE
  CASE s.phase
   WHEN 0 THEN
    PERFORM public.auto_complete_appointments();
    SELECT EXISTS(SELECT 1 FROM public.appointments WHERE status='scheduled' AND
      (date<(now() AT TIME ZONE 'America/Sao_Paulo')::date OR (date=(now() AT TIME ZONE 'America/Sao_Paulo')::date AND end_time<=(now() AT TIME ZONE 'America/Sao_Paulo')::time))) INTO more;
   WHEN 1 THEN PERFORM public.fn_reconcile_notification_logs();
   WHEN 2 THEN n:=private.enqueue_appointment_reminder_batch(100);more:=n=100;
   ELSE RAISE EXCEPTION 'invalid_appointments_phase';
  END CASE;
 END IF;
 next_phase:=s.phase+CASE WHEN more THEN 0 ELSE 1 END;
 UPDATE private.database_task_progress SET phase=next_phase,
  running=next_phase<CASE WHEN p_task='cleanup' THEN 12 ELSE 3 END,
  completed_at=CASE WHEN next_phase>=CASE WHEN p_task='cleanup' THEN 12 ELSE 3 END THEN clock_timestamp() ELSE completed_at END,
  updated_at=clock_timestamp(),processed=processed+n WHERE task_name=p_task RETURNING * INTO s;
 RETURN to_jsonb(s);
END $$;
REVOKE ALL ON FUNCTION private.run_database_task_slice(text,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.run_database_task_slice(text,boolean) IS 'Executes one bounded SQL phase and commits its checkpoint with its work. Transaction-scoped advisory locking prevents overlap; rollback preserves the prior checkpoint and source rows. It never commits inside a function.';
CREATE OR REPLACE FUNCTION private.cleanup_logs_and_rate_limits() RETURNS void LANGUAGE sql SET search_path='' AS $$SELECT private.run_database_task_slice('cleanup',true)$$;
COMMENT ON FUNCTION private.cleanup_logs_and_rate_limits() IS 'Starts or resumes the daily retention pass with one bounded slice. Retention policies remain unchanged; continuation completes remaining phases in separate transactions.';
CREATE OR REPLACE FUNCTION public.run_cron_auto_complete_and_reminders() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT private.run_database_task_slice('appointments',true)$$;
COMMENT ON FUNCTION public.run_cron_auto_complete_and_reminders() IS 'Starts or resumes bounded appointment maintenance. In-flight work is preserved instead of restarting the whole logical pass at each scheduler tick.';
CREATE FUNCTION private.continue_database_tasks() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE task text;
BEGIN
 SELECT p.task_name INTO task FROM private.database_task_progress p
 JOIN cron.job j ON j.jobname=CASE WHEN p.task_name='cleanup' THEN 'delete' ELSE 'appointments' END
 WHERE p.running AND j.active ORDER BY p.updated_at,p.task_name LIMIT 1;
 IF task IS NOT NULL THEN PERFORM private.run_database_task_slice(task,false); END IF;
END $$;
REVOKE ALL ON FUNCTION private.continue_database_tasks() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.continue_database_tasks() IS 'Continues one unfinished SQL task per invocation, preferring the least recently served task. Disabled parent schedules, including P2, do not execute work.';
CREATE INDEX billing_worker_retention_idx ON private.billing_worker_runs(dispatched_at);
COMMENT ON INDEX private.billing_worker_retention_idx IS 'Bounds candidate selection for maintenance as retained history grows.';
CREATE INDEX gallery_upload_expiry_idx ON private.gallery_upload_slots(expires_at) WHERE expires_at IS NOT NULL;
COMMENT ON INDEX private.gallery_upload_expiry_idx IS 'Bounds candidate selection for maintenance as retained history grows.';
CREATE INDEX gallery_upload_retention_idx ON private.gallery_upload_slots(quota_date) WHERE expires_at IS NULL;
COMMENT ON INDEX private.gallery_upload_retention_idx IS 'Bounds candidate selection for maintenance as retained history grows.';
CREATE INDEX partner_controls_retention_idx ON private.partner_request_controls(updated_at);
COMMENT ON INDEX private.partner_controls_retention_idx IS 'Bounds candidate selection for maintenance as retained history grows.';
CREATE INDEX signup_jobs_retention_idx ON private.signup_confirmation_jobs(finished_at) WHERE status IN ('accepted','canceled','dead_letter');
COMMENT ON INDEX private.signup_jobs_retention_idx IS 'Bounds candidate selection for maintenance as retained history grows.';
CREATE INDEX storage_queue_retention_idx ON public.storage_delete_queue(finished_at) WHERE status IN ('succeeded','skipped');
COMMENT ON INDEX storage_queue_retention_idx IS 'Bounds candidate selection for maintenance as retained history grows.';
CREATE INDEX overdue_cycles_retention_idx ON private.billing_overdue_cycles(completed_at) WHERE status='completed';
COMMENT ON INDEX private.overdue_cycles_retention_idx IS 'Bounds candidate selection for maintenance as retained history grows.';
CREATE INDEX appointments_completion_due_idx ON public.appointments(date,end_time,id) WHERE status='scheduled';
COMMENT ON INDEX appointments_completion_due_idx IS 'Bounds candidate selection for maintenance as retained history grows.';
CREATE INDEX notification_legacy_pending_idx ON public.notifications_logs(created_at,id) WHERE NOT recovery_enabled AND status='pending';
COMMENT ON INDEX notification_legacy_pending_idx IS 'Bounds candidate selection for maintenance as retained history grows.';
CREATE OR REPLACE FUNCTION private.read_routine_monitor(p private.routine_monitor_policies)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE j record; previous jsonb; success_at timestamptz; success_id bigint;
 baseline timestamptz; failed integer:=0; first_failure bigint; unfinished timestamptz;
 issue text; jobs integer; evidence jsonb; task_progress private.database_task_progress;
BEGIN
 -- The central evidence is a bounded checkpoint, surviving pg_cron history retention.
 SELECT m.evidence INTO previous FROM private.monitor_occurrences m
 WHERE m.rule_code='scheduled_routine_issue' AND m.evidence->>'routine_name'=p.routine_name
  AND (m.evidence->>'policy_since')::timestamptz=p.monitoring_since
 ORDER BY m.opened_at DESC,m.id DESC LIMIT 1;
 SELECT count(*) INTO jobs FROM cron.job WHERE jobname=p.routine_name;
 SELECT jobid,active INTO j FROM cron.job WHERE jobname=p.routine_name ORDER BY jobid LIMIT 1;
 IF jobs=0 THEN issue:='job_missing';
 ELSIF jobs>1 THEN issue:='job_ambiguous';
 ELSIF NOT j.active THEN issue:='job_disabled';
 ELSIF current_setting('cron.log_run',true)='off' THEN issue:='history_disabled'; END IF;
 IF jobs=1 THEN
  SELECT end_time,runid INTO success_at,success_id FROM cron.job_run_details
  WHERE jobid=j.jobid AND status='succeeded' AND end_time IS NOT NULL
   AND start_time>=p.monitoring_since AND end_time<=now() AND end_time>=start_time
  ORDER BY end_time DESC,runid DESC LIMIT 1;
 END IF;
 baseline:=greatest(p.monitoring_since,success_at,
  (previous->'initial'->>'baseline_success_at')::timestamptz,
  (previous->>'recovery_success_at')::timestamptz);
 IF jobs=1 THEN
  SELECT count(*)::integer,min(runid) INTO failed,first_failure FROM cron.job_run_details
  WHERE jobid=j.jobid AND status='failed' AND start_time>=baseline AND start_time<=now();
  SELECT min(start_time) INTO unfinished FROM cron.job_run_details
  WHERE jobid=j.jobid AND status NOT IN ('succeeded','failed') AND end_time IS NULL
   AND start_time>=baseline AND start_time<=now();
 END IF;
 IF issue IS NULL THEN
  IF failed>=p.failure_threshold THEN issue:='consecutive_failures';
  ELSIF unfinished IS NOT NULL AND now()-unfinished>p.max_run_age THEN issue:='run_unconfirmed';
  ELSIF now()-baseline>p.max_success_age THEN issue:='success_overdue'; END IF;
 END IF;
 IF issue IS NULL AND p.routine_name IN ('appointments','delete') THEN
  SELECT * INTO task_progress FROM private.database_task_progress WHERE task_name=CASE WHEN p.routine_name='delete' THEN 'cleanup' ELSE 'appointments' END;
  IF task_progress.running AND now()-task_progress.started_at>(CASE WHEN p.routine_name='delete' THEN interval '36 hours' ELSE interval '45 minutes' END) THEN issue:='work_overdue'; END IF;
 END IF;
 evidence:=jsonb_build_object('issue',issue,'job_id',j.jobid,'baseline_success_at',baseline,
  'latest_success_at',success_at,'latest_success_run_id',success_id,
  'observed_failures',failed,'first_failed_run_id',first_failure,'unfinished_since',unfinished);
 RETURN evidence||jsonb_build_object('work_progress',to_jsonb(task_progress));
END $function$
;
