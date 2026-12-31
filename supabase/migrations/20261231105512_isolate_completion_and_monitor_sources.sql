CREATE OR REPLACE FUNCTION private.run_database_task_slice(p_task text, p_start boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  PERFORM public.auto_complete_appointments();
  SELECT EXISTS(SELECT 1 FROM public.appointments WHERE status='scheduled' AND
    (date<(now() AT TIME ZONE 'America/Sao_Paulo')::date OR (date=(now() AT TIME ZONE 'America/Sao_Paulo')::date AND end_time<=(now() AT TIME ZONE 'America/Sao_Paulo')::time))) INTO more;
 END IF;
 next_phase:=s.phase+CASE WHEN more THEN 0 ELSE 1 END;
 UPDATE private.database_task_progress SET phase=next_phase,
  running=next_phase<CASE WHEN p_task='cleanup' THEN 12 ELSE 1 END,
  completed_at=CASE WHEN next_phase>=CASE WHEN p_task='cleanup' THEN 12 ELSE 1 END THEN clock_timestamp() ELSE completed_at END,
  updated_at=clock_timestamp(),processed=processed+n WHERE task_name=p_task RETURNING * INTO s;
 RETURN to_jsonb(s);
END $function$;

UPDATE private.database_task_progress SET phase=0 WHERE task_name='appointments';

COMMENT ON TABLE private.database_task_progress IS 'Bounded progress for independent appointment completion and daily retention. Each row owns its pass; notification work has no phase here. Slices commit their work and progress atomically.';

CREATE OR REPLACE FUNCTION private.continue_database_tasks() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM cron.job WHERE jobname='delete' AND active)
  AND EXISTS(SELECT 1 FROM private.database_task_progress WHERE task_name='cleanup' AND running) THEN
  PERFORM private.run_database_task_slice('cleanup',false);
 END IF;
END $$;
COMMENT ON FUNCTION private.continue_database_tasks() IS 'Continues only the retention pass while its parent job is active. Appointment completion has an independent continuation and cannot be blocked by cleanup failures.';
CREATE FUNCTION private.continue_appointment_completion() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM cron.job WHERE jobname='appointments' AND active)
  AND EXISTS(SELECT 1 FROM private.database_task_progress WHERE task_name='appointments' AND running) THEN
  PERFORM private.run_database_task_slice('appointments',false);
 END IF;
END $$;
REVOKE ALL ON FUNCTION private.continue_appointment_completion() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.continue_appointment_completion() IS 'Continues a bounded completion-only pass while its parent is active, using the same per-task lock as the starter. Never runs notification or retention work.';
COMMENT ON FUNCTION private.run_database_task_slice(text,boolean) IS 'Shared bounded executor with independent progress and locks per work family. Appointments performs completion only; cleanup retains its existing twelve retention phases.';

CREATE FUNCTION private.monitor_domain_signals(p_source text) RETURNS TABLE(case_key text,rule_code text,business_id uuid,evidence jsonb) LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
 CASE p_source
 WHEN 'billing_events' THEN RETURN QUERY SELECT DISTINCT ON (s.case_key) s.case_key,s.rule_code,s.business_id,s.evidence FROM (
select
      'billing_event:' || e.id::text as case_key,
      'billing_event_dead_letter'::text as rule_code,
      e.business_id,
      jsonb_build_object('event_id', e.id, 'event_type', e.event_type,
        'attempts', e.attempt_count, 'error', left(coalesce(e.processing_error, ''), 160)) as evidence,
      10 as priority
    from public.billing_events e
    where e.processing_status = 'dead_letter'
      and e.attempt_count >= 8
      and e.event_type <> 'GATEWAY_CANCELED_DB_SYNC_FAILED'
) s(case_key,rule_code,business_id,evidence,priority) ORDER BY s.case_key,s.priority DESC;
 WHEN 'provider_sync' THEN RETURN QUERY SELECT DISTINCT ON (s.case_key) s.case_key,s.rule_code,s.business_id,s.evidence FROM (
select
      'provider_sync:' || bs.id::text || ':' ||
        coalesce(bs.provider_sync_operation, '') || ':' ||
        coalesce(extract(epoch from bs.provider_sync_requested_at)::bigint::text, 'none'),
      'provider_sync_failed',
      bs.business_id,
      jsonb_build_object('subscription_id', bs.id, 'operation', bs.provider_sync_operation,
        'attempts', bs.provider_sync_attempts,
        'error', left(coalesce(bs.provider_sync_last_error, ''), 160)),
      10
    from public.business_subscriptions bs
    where bs.provider_sync_status = 'failed' and bs.provider_sync_attempts >= 8
 UNION ALL
select 'provider_sync:'||bs.id::text||':'||coalesce(bs.provider_sync_operation,'')||':'||
        coalesce(extract(epoch from bs.provider_sync_requested_at)::bigint::text,'none'),
      'provider_sync_unconfirmed',bs.business_id,
      jsonb_build_object('subscription_id',bs.id,'operation',bs.provider_sync_operation,
        'uncertain_attempts',bs.provider_sync_uncertain_count,'requested_at',bs.provider_sync_requested_at),5
    from public.business_subscriptions bs
    where bs.provider_sync_status<>'synced' and bs.provider_sync_operation is not null
      and bs.provider_sync_uncertain_count>=2
) s(case_key,rule_code,business_id,evidence,priority) ORDER BY s.case_key,s.priority DESC;
 WHEN 'notifications' THEN RETURN QUERY SELECT DISTINCT ON (s.case_key) s.case_key,s.rule_code,s.business_id,s.evidence FROM (
select 'notification:' || n.id::text,
      case when n.status='error' and (not n.recovery_enabled or n.retry_stopped_at is not null)
        then 'notification_error' else 'notification_delayed' end, null::uuid,
      jsonb_build_object('log_id',n.id,'event',n.event,'observed_status',n.status,
        'reason',case when n.status='error' and (not n.recovery_enabled or n.retry_stopped_at is not null)
          then 'delivery_stopped' else 'dispatch_overdue' end),10
    from public.notifications_logs n
    where ((n.status='error' and (not n.recovery_enabled or n.retry_stopped_at is not null))
      or (n.recovery_enabled and n.retry_stopped_at is null and n.status in ('pending','error')
        and ((n.dispatch_claim_token is null and n.dispatch_next_attempt_at<now()-interval '15 minutes')
          or n.dispatch_lease_until<now()-interval '15 minutes')))
      AND ((n.status='error' AND (NOT n.recovery_enabled OR n.retry_stopped_at IS NOT NULL))
        OR (private.notification_recovery_stop_reason(n) IS NULL AND NOT EXISTS(SELECT 1 FROM private.external_service_cooldowns WHERE scope='notification_email' AND blocked_until>clock_timestamp())))
) s(case_key,rule_code,business_id,evidence,priority) ORDER BY s.case_key,s.priority DESC;
 WHEN 'auth_email' THEN RETURN QUERY SELECT DISTINCT ON (s.case_key) s.case_key,s.rule_code,s.business_id,s.evidence FROM (
select a.*,10 from private.auth_email_monitor_signals() a
) s(case_key,rule_code,business_id,evidence,priority) ORDER BY s.case_key,s.priority DESC;
 WHEN 'owner_actions' THEN RETURN QUERY SELECT DISTINCT ON (s.case_key) s.case_key,s.rule_code,s.business_id,s.evidence FROM (
select 'reactivation:' || bs.reactivation_request_id::text,
      case when bs.reactivation_verification_failure_kind = 'provider_unavailable'
        then 'reactivation_verification_unavailable' else 'reactivation_reconciliation_failed' end,
      bs.business_id,
      jsonb_build_object('request_id', bs.reactivation_request_id,
        'failed_checks', bs.reactivation_verification_failures,
        'failure_kind', bs.reactivation_verification_failure_kind,
        'last_error', bs.reactivation_verification_last_error), 10
    from public.business_subscriptions bs
    where bs.reactivation_request_id is not null
      and bs.reactivation_verification_failures >= 2
 UNION ALL
select 'cancel:' || bs.billing_action_request_id::text,
      case when bs.cancel_verification_failure_kind = 'provider_unavailable'
        then 'cancel_verification_unavailable' else 'cancel_reconciliation_failed' end,
      bs.business_id,
      jsonb_build_object('request_id', bs.billing_action_request_id,
        'failed_checks', bs.cancel_verification_failures,
        'failure_kind', bs.cancel_verification_failure_kind,
        'last_error', bs.cancel_verification_last_error), 10
    from public.business_subscriptions bs
    where bs.billing_action_kind = 'cancel'
      and bs.billing_action_request_id is not null
      and bs.cancel_verification_failures >= 2
 UNION ALL
select 'reactivation:' || coalesce(nullif(e.payload->>'request_id', ''), e.id::text),
      'reactivation_failed', e.business_id,
      jsonb_build_object('event_id', e.id, 'request_id', e.payload->>'request_id',
        'reason', left(coalesce(e.payload->>'reason', ''), 160)), 20
    from public.billing_events e
    where e.event_type = 'OWNER_SUBSCRIPTION_REACTIVATION_FAILED'
 UNION ALL
select
      'cancel:' || coalesce(nullif(e.payload->>'billing_action_request_id', ''), e.id::text),
      'cancel_db_sync_failed', e.business_id,
      jsonb_build_object('event_id', e.id,
        'provider_subscription_id', e.provider_subscription_id,
        'error', left(coalesce(e.payload->>'error', e.processing_error, ''), 160)),
      20
    from public.billing_events e
    join public.business_subscriptions bs on bs.business_id = e.business_id
    where e.event_type = 'GATEWAY_CANCELED_DB_SYNC_FAILED'
      and (bs.provider_status is distinct from 'DELETED' or bs.canceled_at is null)
      and not exists (
        select 1 from public.billing_events resolved
        where resolved.business_id = e.business_id
          and resolved.provider_subscription_id is not distinct from e.provider_subscription_id
          and resolved.created_at > e.created_at
          and resolved.event_type in ('SUBSCRIPTION_DELETED', 'OWNER_SUBSCRIPTION_CANCELED')
      )
) s(case_key,rule_code,business_id,evidence,priority) ORDER BY s.case_key,s.priority DESC;
 WHEN 'signup_confirmations' THEN RETURN QUERY SELECT DISTINCT ON (s.case_key) s.case_key,s.rule_code,s.business_id,s.evidence FROM (
select 'signup_confirmation:' || j.id::text, 'signup_confirmation_pending', null::uuid,
      jsonb_build_object('job_id',j.id,'last_attempt_at',j.updated_at,'reason',
        case when j.status='dead_letter' then j.last_error else 'worker_delayed' end,'attempts',j.attempts), 10
    from private.signup_confirmation_jobs j where j.status='dead_letter'
      or (j.status='pending' and j.next_attempt_at<now()-interval '15 minutes')
      or (j.status='processing' and j.lease_until<now()-interval '15 minutes')
) s(case_key,rule_code,business_id,evidence,priority) ORDER BY s.case_key,s.priority DESC;
 WHEN 'storage_deletions' THEN RETURN QUERY SELECT DISTINCT ON (s.case_key) s.case_key,s.rule_code,s.business_id,s.evidence FROM (
select 'storage_delete:'||q.id::text,'storage_delete_failed',null::uuid,
      jsonb_build_object('queue_id',q.id,'bucket',q.bucket,'failures',q.failure_events),10
    from public.storage_delete_queue q where q.status='failed' and q.failure_count=2
 UNION ALL
select 'storage_rate_limit:'||q.id::text,'storage_provider_throttled',null::uuid,
      jsonb_build_object('queue_id',q.id,'bucket',q.bucket,'pauses',q.deferred_events),10
    from public.storage_delete_queue q where q.status in ('pending','processing','uncertain')
      and q.deferred_count>=2 and q.last_reason='storage_rate_limited'
) s(case_key,rule_code,business_id,evidence,priority) ORDER BY s.case_key,s.priority DESC;
 ELSE RAISE EXCEPTION 'invalid_monitor_domain_source'; END CASE;
END $$;
REVOKE ALL ON FUNCTION private.monitor_domain_signals(text) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.monitor_domain_signals(text) IS 'Existing domain signal queries split by fixed source. Keeps original evidence, priority and suppression predicates while allowing independent scan failure handling.';

CREATE OR REPLACE FUNCTION private.monitor_active_signals() RETURNS TABLE(case_key text,rule_code text,business_id uuid,evidence jsonb) LANGUAGE sql STABLE SET search_path='' AS $$
SELECT * FROM private.monitor_domain_signals('billing_events')
UNION ALL
SELECT * FROM private.monitor_domain_signals('provider_sync')
UNION ALL
SELECT * FROM private.monitor_domain_signals('notifications')
UNION ALL
SELECT * FROM private.monitor_domain_signals('auth_email')
UNION ALL
SELECT * FROM private.monitor_domain_signals('owner_actions')
UNION ALL
SELECT * FROM private.monitor_domain_signals('signup_confirmations')
UNION ALL
SELECT * FROM private.monitor_domain_signals('storage_deletions')
$$;

CREATE TABLE private.monitor_source_state (
 source text PRIMARY KEY CHECK(source IN ('routine_supervision','storage_queue','storage_worker','billing_worker','asaas_quota','domain_billing_events','domain_provider_sync','domain_notifications','domain_auth_email','domain_owner_actions','domain_signup_confirmations','domain_storage_deletions','billing_signals','domain_recovery','delivery_dispatch')),
 consecutive_failures integer NOT NULL DEFAULT 0 CHECK(consecutive_failures BETWEEN 0 AND 1000000),
 episode_id uuid NOT NULL DEFAULT gen_random_uuid(),
 first_failure_at timestamptz,
 last_failure_at timestamptz,
 last_success_at timestamptz,
 last_sqlstate text CHECK(last_sqlstate IS NULL OR last_sqlstate~'^[A-Z0-9]{5}$')
);
ALTER TABLE private.monitor_source_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.monitor_source_state FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE private.monitor_source_state IS 'Bounded checkpoint per fixed central scan source. Not an execution log: source errors open episodes in the existing incident table after two consecutive observations; only that source succeeding proves recovery. No recurring cleanup required.';
COMMENT ON COLUMN private.monitor_source_state.source IS 'Fixed internal source identity; not user-controlled or dynamically extensible.';
COMMENT ON COLUMN private.monitor_source_state.consecutive_failures IS 'Committed consecutive failed source scans; resets only on a successful scan of this source.';
COMMENT ON COLUMN private.monitor_source_state.episode_id IS 'Stable failure-episode identity until a successful observation; avoids repeated incident emails.';
COMMENT ON COLUMN private.monitor_source_state.first_failure_at IS 'First failure in the current episode, retained independently of cron history.';
COMMENT ON COLUMN private.monitor_source_state.last_failure_at IS 'Most recent confirmed source scan failure.';
COMMENT ON COLUMN private.monitor_source_state.last_success_at IS 'Most recent completed scan of this source; no signal is a valid successful scan.';
COMMENT ON COLUMN private.monitor_source_state.last_sqlstate IS 'Safe SQLSTATE only; raw SQL errors, credentials and provider bodies are never copied to incidents.';
COMMENT ON INDEX private.monitor_source_state_pkey IS 'One fixed checkpoint per source; bounds state size and provides direct lookup without scanning incident history.';

CREATE FUNCTION private.record_monitor_source_result(p_source text,p_sqlstate text DEFAULT NULL) RETURNS void
 LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s private.monitor_source_state; observed timestamptz:=clock_timestamp();
BEGIN
 INSERT INTO private.monitor_source_state(source) VALUES(p_source) ON CONFLICT(source) DO NOTHING;
 SELECT * INTO s FROM private.monitor_source_state WHERE source=p_source FOR UPDATE;
 IF p_sqlstate IS NULL THEN
  UPDATE private.monitor_source_state SET consecutive_failures=0,first_failure_at=NULL,
   last_success_at=observed,last_sqlstate=NULL WHERE source=p_source;
  UPDATE private.monitor_occurrences SET evidence=evidence||jsonb_build_object('recovery_success_at',observed)
   WHERE rule_code='monitor_source_failure' AND evidence->>'monitor_source'=p_source AND status='open'
    AND evidence->>'recovery_success_at' IS NULL;
 ELSE
  UPDATE private.monitor_source_state SET
   episode_id=CASE WHEN consecutive_failures=0 THEN gen_random_uuid() ELSE episode_id END,
   first_failure_at=CASE WHEN consecutive_failures=0 THEN observed ELSE first_failure_at END,
   consecutive_failures=least(1000000,consecutive_failures+1),last_failure_at=observed,last_sqlstate=p_sqlstate
   WHERE source=p_source RETURNING * INTO s;
  IF s.consecutive_failures>=2 THEN
   INSERT INTO private.monitor_occurrences(case_key,rule_code,evidence)
    VALUES('monitor_source:'||p_source||':'||s.episode_id::text,'monitor_source_failure',
      jsonb_build_object('monitor_source',p_source,'initial',jsonb_build_object('first_failure_at',s.first_failure_at,
       'last_failure_at',s.last_failure_at,'sqlstate',s.last_sqlstate,'failure_threshold',2)))
    ON CONFLICT(case_key) DO UPDATE SET last_seen_at=observed,
     latest_signal=jsonb_build_object('failed_scans',s.consecutive_failures,'last_failure_at',observed,'sqlstate',s.last_sqlstate)
    WHERE monitor_occurrences.status='open';
  END IF;
 END IF;
 -- A delivery accepted later may close an already recovered episode even if a
 -- different failure episode has since begun. Never infer recovery of that new episode.
 UPDATE private.monitor_occurrences SET status='resolved',resolved_at=observed,
   resolution_source='automatic',resolution_outcome='monitor_source_scan_succeeded'
  WHERE rule_code='monitor_source_failure' AND evidence->>'monitor_source'=p_source AND status='open'
   AND evidence->>'recovery_success_at' IS NOT NULL
   AND (email_status='accepted' OR (email_status='pending' AND email_last_attempt_at IS NULL));
END $$;
REVOKE ALL ON FUNCTION private.record_monitor_source_result(text,text) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.record_monitor_source_result(text,text) IS 'Records source-specific evidence after its isolated scan. Reuses one incident per episode, freezes the initial email, preserves manual acknowledgements and pending delivery claims, and resolves only on a successful scan of the same source.';

CREATE OR REPLACE FUNCTION private.scan_monitor_occurrences() RETURNS integer
 LANGUAGE plpgsql SET search_path='' AS $$
DECLARE source text; signal record; changed integer:=0; delta integer; failure_code text;
BEGIN
 -- Serialize observations so an older result cannot overwrite a newer source state.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('central-source-scan',0)) THEN RETURN 0; END IF;
 FOREACH source IN ARRAY ARRAY['routine_supervision','storage_queue','storage_worker','billing_worker','asaas_quota','domain_billing_events','domain_provider_sync','domain_notifications','domain_auth_email','domain_owner_actions','domain_signup_confirmations','domain_storage_deletions','billing_signals','domain_recovery','delivery_dispatch'] LOOP
  failure_code:=NULL;delta:=0;
  BEGIN
   CASE source
    WHEN 'routine_supervision' THEN delta:=private.refresh_routine_monitoring();
    WHEN 'storage_queue' THEN PERFORM private.refresh_storage_delete_queue();
    WHEN 'storage_worker' THEN delta:=private.refresh_storage_worker_monitoring();
    WHEN 'billing_worker' THEN PERFORM private.refresh_billing_worker_runs();
    WHEN 'asaas_quota' THEN PERFORM private.refresh_asaas_quota_monitoring();
    WHEN 'billing_signals' THEN
     FOR signal IN SELECT * FROM private.billing_worker_monitor_signals() LOOP
      PERFORM private.observe_monitor_signal(signal.case_key,signal.rule_code,signal.business_id,signal.evidence);delta:=delta+1;
     END LOOP;
    WHEN 'domain_recovery' THEN delta:=private.refresh_domain_monitor_recovery();
    WHEN 'delivery_dispatch' THEN PERFORM private.request_monitor_delivery();
    ELSE
     FOR signal IN SELECT * FROM private.monitor_domain_signals(substr(source,8)) LOOP
      PERFORM private.observe_monitor_signal(signal.case_key,signal.rule_code,signal.business_id,signal.evidence);delta:=delta+1;
     END LOOP;
   END CASE;
  EXCEPTION WHEN OTHERS THEN
   GET STACKED DIAGNOSTICS failure_code=RETURNED_SQLSTATE;
   delta:=0;
  END;
  -- Outside the subtransaction: a failed source cannot erase its own failure evidence.
  -- Failures of the evidence store itself remain visible as failed cron executions.
  PERFORM private.record_monitor_source_result(source,failure_code);
  changed:=changed+coalesce(delta,0);
 END LOOP;
 RETURN changed;
END $$;
COMMENT ON FUNCTION private.scan_monitor_occurrences() IS 'Runs fixed scan sources in independent subtransactions and checkpoints each outcome. A source failure cannot roll back other sources. SQL cancellation and infrastructure failures are not hidden; cron history remains the fallback. Domain query semantics and provider delivery controls are preserved.';
