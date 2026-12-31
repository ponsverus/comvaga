CREATE OR REPLACE FUNCTION private.monitor_active_signals()
 RETURNS TABLE(case_key text, rule_code text, business_id uuid, evidence jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select distinct on (s.case_key)
    s.case_key, s.rule_code, s.business_id, s.evidence
  from (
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

    union all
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

    union all
    select 'notification:' || n.id::text,
      case when n.status='error' and (not n.recovery_enabled or n.retry_stopped_at is not null)
        then 'notification_error' else 'notification_delayed' end, null::uuid,
      jsonb_build_object('log_id',n.id,'event',n.event,'observed_status',n.status,
        'reason',case when n.status='error' and (not n.recovery_enabled or n.retry_stopped_at is not null)
          then 'delivery_stopped' else 'dispatch_overdue' end),10
    from public.notifications_logs n
    where (n.status='error' and (not n.recovery_enabled or n.retry_stopped_at is not null))
      or (n.recovery_enabled and n.retry_stopped_at is null and n.status in ('pending','error')
        and ((n.dispatch_claim_token is null and n.dispatch_next_attempt_at<now()-interval '15 minutes')
          or n.dispatch_lease_until<now()-interval '15 minutes'))
    union all
    select a.*,10 from private.auth_email_monitor_signals() a
    union all
    select 'provider_sync:'||bs.id::text||':'||coalesce(bs.provider_sync_operation,'')||':'||
        coalesce(extract(epoch from bs.provider_sync_requested_at)::bigint::text,'none'),
      'provider_sync_unconfirmed',bs.business_id,
      jsonb_build_object('subscription_id',bs.id,'operation',bs.provider_sync_operation,
        'uncertain_attempts',bs.provider_sync_uncertain_count,'requested_at',bs.provider_sync_requested_at),5
    from public.business_subscriptions bs
    where bs.provider_sync_status<>'synced' and bs.provider_sync_operation is not null
      and bs.provider_sync_uncertain_count>=2

    union all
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

    union all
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

    union all
    select 'reactivation:' || coalesce(nullif(e.payload->>'request_id', ''), e.id::text),
      'reactivation_failed', e.business_id,
      jsonb_build_object('event_id', e.id, 'request_id', e.payload->>'request_id',
        'reason', left(coalesce(e.payload->>'reason', ''), 160)), 20
    from public.billing_events e
    where e.event_type = 'OWNER_SUBSCRIPTION_REACTIVATION_FAILED'

    union all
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
    union all
    select 'signup_confirmation:' || j.id::text, 'signup_confirmation_pending', null::uuid,
      jsonb_build_object('job_id',j.id,'last_attempt_at',j.updated_at,'reason',
        case when j.status='dead_letter' then j.last_error else 'worker_delayed' end,'attempts',j.attempts), 10
    from private.signup_confirmation_jobs j where j.status='dead_letter'
      or (j.status='pending' and j.next_attempt_at<now()-interval '15 minutes')
      or (j.status='processing' and j.lease_until<now()-interval '15 minutes')
    union all
    select 'storage_delete:'||q.id::text,'storage_delete_failed',null::uuid,
      jsonb_build_object('queue_id',q.id,'bucket',q.bucket,'failures',q.failure_events),10
    from public.storage_delete_queue q where q.status='failed' and q.failure_count=2
    union all
    select 'storage_rate_limit:'||q.id::text,'storage_provider_throttled',null::uuid,
      jsonb_build_object('queue_id',q.id,'bucket',q.bucket,'pauses',q.deferred_events),10
    from public.storage_delete_queue q where q.status in ('pending','processing','uncertain')
      and q.deferred_count>=2 and q.last_reason='storage_rate_limited'
  ) s
  order by s.case_key, s.priority desc;
$function$
;
CREATE OR REPLACE FUNCTION private.refresh_storage_worker_monitoring()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE good_at timestamptz; last_case private.monitor_occurrences; first_bad uuid; last_bad timestamptz;
 bad_count integer; samples jsonb; changed integer:=0; added integer;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('storage-worker-monitoring',0)) THEN RETURN 0; END IF;
 UPDATE private.storage_worker_runs r SET http_checked_at=now(),http_status_code=h.status_code,
  http_timed_out=coalesce(h.timed_out,false),http_transport_failed=nullif(h.error_msg,'') IS NOT NULL
 FROM net._http_response h WHERE r.net_request_id=h.id AND r.http_checked_at IS NULL;
 SELECT * INTO last_case FROM private.monitor_occurrences WHERE rule_code='storage_worker_unhealthy'
  ORDER BY opened_at DESC,id DESC LIMIT 1;
 SELECT greatest(max(dispatched_at),(last_case.evidence->'initial'->>'baseline_success_at')::timestamptz,
  (last_case.evidence->>'recovery_dispatch_at')::timestamptz) INTO good_at
 FROM private.storage_worker_runs WHERE worker_result='completed';
 -- Preserve a successful checkpoint before the thirty-day ledger retention runs.
 IF good_at IS NOT NULL THEN
  UPDATE private.monitor_occurrences m SET evidence=m.evidence||jsonb_build_object('recovery_dispatch_at',good_at)
  WHERE rule_code='storage_worker_unhealthy'
   AND good_at>(m.evidence->'initial'->>'last_bad_dispatch_at')::timestamptz
   AND (m.evidence->>'recovery_dispatch_at' IS NULL OR (m.evidence->>'recovery_dispatch_at')::timestamptz<good_at);
 END IF;
 UPDATE private.monitor_occurrences SET status='resolved',resolved_at=now(),resolution_source='automatic',
  resolution_outcome='storage_worker_execution_recovered'
 WHERE rule_code='storage_worker_unhealthy' AND status='open' AND evidence->>'recovery_dispatch_at' IS NOT NULL
  AND (email_status='accepted' OR (email_status='pending' AND email_last_attempt_at IS NULL));
 -- A mature recorded dispatch, never mere queue age, is the evidence for this signal.
 WITH bad AS MATERIALIZED (
  SELECT r.*,CASE WHEN worker_result='failed' THEN 'worker_failed'
   WHEN http_status_code BETWEEN 400 AND 599 THEN 'http_rejected'
   ELSE 'worker_unconfirmed' END AS reason
  FROM private.storage_worker_runs r
  WHERE dispatched_at<now()-interval '5 minutes' AND (good_at IS NULL OR dispatched_at>good_at)
   AND worker_result IS DISTINCT FROM 'completed'
 ), first_two AS (
  SELECT * FROM bad ORDER BY dispatched_at,id LIMIT 2
 )
 SELECT (SELECT count(*)::integer FROM bad),
  (SELECT id FROM bad ORDER BY dispatched_at,id LIMIT 1),
  (SELECT max(dispatched_at) FROM bad),
  (SELECT jsonb_agg(jsonb_build_object('run_id',id,'at',dispatched_at,'started',worker_started_at IS NOT NULL,
    'http_status',http_status_code,'reason',reason) ORDER BY dispatched_at,id) FROM first_two)
 INTO bad_count,first_bad,last_bad,samples;
 IF bad_count>=2 THEN
  -- Manual acknowledgement suppresses an unchanged episode; new success permits a new one.
  IF last_case.id IS NOT NULL AND last_case.evidence->>'recovery_dispatch_at' IS NULL
   AND coalesce((last_case.evidence->'initial'->>'baseline_success_at')::timestamptz,'epoch')>=coalesce(good_at,'epoch') THEN
   UPDATE private.monitor_occurrences SET last_seen_at=now(),
    evidence=evidence||jsonb_build_object('latest_bad_count',bad_count,'latest_bad_dispatch_at',last_bad)
    WHERE id=last_case.id AND status='open';
  ELSE
   INSERT INTO private.monitor_occurrences(case_key,rule_code,evidence) VALUES(
    'storage_worker:'||first_bad::text,'storage_worker_unhealthy',jsonb_build_object('initial',
     jsonb_build_object('baseline_success_at',good_at,'last_bad_dispatch_at',last_bad,'bad_count',bad_count,'samples',samples)))
   ON CONFLICT(case_key) DO NOTHING;
   GET DIAGNOSTICS added=ROW_COUNT;changed:=changed+added;
  END IF;
 END IF;
 -- The existing per-file uncertainty counter includes actual started attempts only.
 INSERT INTO private.monitor_occurrences(case_key,rule_code,evidence)
 SELECT 'storage_delete:'||q.id::text,'storage_delete_unconfirmed',jsonb_build_object('initial',
  jsonb_build_object('queue_id',q.id,'bucket',q.bucket,'object_id',q.object_id,'object_version',q.object_version,
   'uncertain_count',q.uncertain_count,'attempts',q.attempt_count,'last_attempt_at',q.last_attempt_at))
 FROM public.storage_delete_queue q WHERE q.status IN ('pending','uncertain') AND q.uncertain_count>=2
  AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.id=q.object_id AND o.version=q.object_version AND o.bucket_id=q.bucket AND o.name=q.path)
  AND NOT ((q.bucket='logos' AND EXISTS(SELECT 1 FROM public.businesses WHERE logo_path IN(q.path,q.bucket||'/'||q.path)))
   OR (q.bucket='avatars' AND EXISTS(SELECT 1 FROM public.clients WHERE avatar_path IN(q.path,q.bucket||'/'||q.path)))
   OR (q.bucket='galleries' AND EXISTS(SELECT 1 FROM public.galleries WHERE path IN(q.path,q.bucket||'/'||q.path))))
 ON CONFLICT(case_key) DO NOTHING;
 GET DIAGNOSTICS added=ROW_COUNT;changed:=changed+added;
 -- Reconcile exact targets, never infer recovery merely because an old log was purged.
 UPDATE private.monitor_occurrences m SET evidence=m.evidence||jsonb_build_object('file_recovered_at',now())
 WHERE m.rule_code='storage_delete_unconfirmed' AND m.status='open' AND m.evidence->>'file_recovered_at' IS NULL
  AND (EXISTS(SELECT 1 FROM public.storage_delete_queue q WHERE 'storage_delete:'||q.id::text=m.case_key AND q.status IN ('succeeded','skipped'))
   OR NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.id=(m.evidence->'initial'->>'object_id')::uuid
     AND o.version=m.evidence->'initial'->>'object_version'));
 UPDATE private.monitor_occurrences SET status='resolved',resolved_at=now(),resolution_source='automatic',
  resolution_outcome='storage_file_result_recovered'
 WHERE rule_code='storage_delete_unconfirmed' AND status='open' AND evidence->>'file_recovered_at' IS NOT NULL
  AND (email_status='accepted' OR (email_status='pending' AND email_last_attempt_at IS NULL));
 UPDATE private.monitor_occurrences m SET status='resolved',resolved_at=now(),resolution_source='automatic',
  resolution_outcome='storage_provider_pause_recovered'
 WHERE m.rule_code='storage_provider_throttled' AND m.status='open'
  AND (m.email_status='accepted' OR (m.email_status='pending' AND m.email_last_attempt_at IS NULL))
  AND EXISTS(SELECT 1 FROM public.storage_delete_queue q WHERE m.case_key='storage_rate_limit:'||q.id::text
    AND (q.status IN ('succeeded','skipped') OR q.last_reason='storage_http_error'));
 RETURN changed;
END $function$
;
DO $migration$ DECLARE existing_args text; BEGIN
 SELECT pg_get_function_arguments('private.billing_worker_monitor_signals(timestamptz)'::regprocedure) INTO existing_args;
 EXECUTE replace($definition$CREATE OR REPLACE FUNCTION private.billing_worker_monitor_signals(__EXISTING_ARGUMENTS__)
 RETURNS TABLE(case_key text, rule_code text, business_id uuid, evidence jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select
    'billing_worker:' || r.id::text,
    r.issue_code,
    null::uuid,
    jsonb_build_object(
      'run_id', r.id,
      'source', r.source,
      'billing_event_id', r.billing_event_id,
      'net_request_id', r.net_request_id,
      'dispatched_at', r.dispatched_at,
      'http_status', r.http_status_code,
      'http_timed_out', r.http_timed_out,
      'worker_completed', r.worker_completed_at is not null,
      'dead_letter', r.worker_summary->>'dead_letter',
      'retryable', r.worker_summary->>'retryable',
      'stage_results', jsonb_build_object('plan_downgrades',r.worker_summary->'plan_downgrades',
        'overdue_subscription_suspension',r.worker_summary->'overdue_subscription_suspension',
        'error',r.worker_summary->>'error')
    )
  from (
    select b.*,
      case
        when b.worker_completed_at is not null and (
          b.worker_summary->>'error' is not null
          or b.worker_summary->'plan_downgrades'->>'error' is not null
          or b.worker_summary->'overdue_subscription_suspension'->>'error' is not null
          or coalesce(b.worker_summary->'plan_downgrades'->>'failed','0')<>'0'
          or coalesce(b.worker_summary->'overdue_subscription_suspension'->>'failed','0')<>'0'
        ) then 'billing_worker_partial_failure'
        when b.worker_completed_at is not null then null
        when b.http_timed_out is true then 'billing_worker_transport_timeout'
        when b.http_status_code is not null and b.http_status_code not between 200 and 299 then 'billing_worker_http_error'
        when b.http_checked_at is null then 'billing_worker_no_http_result'
        when b.worker_completed_at is null then 'billing_worker_unconfirmed'
        else null
      end as issue_code
    from private.billing_worker_runs b
    where b.dispatched_at < now() - interval '10 minutes'
      and b.dispatched_at >= now() - interval '90 days'
      and b.dispatched_at >= p_monitoring_since
  ) r
  where r.issue_code is not null
  UNION ALL
  SELECT 'billing_overdue_cycle:'||c.id::text,
   CASE WHEN coalesce((c.summary->>'failed')::integer,0)>0 THEN 'billing_worker_partial_failure' ELSE 'billing_worker_unconfirmed' END,
   NULL::uuid,jsonb_build_object('cycle_id',c.id,'source','daily_overdue_cycle','local_date',c.local_date,
    'started_at',c.started_at,'updated_at',c.updated_at,'phase',c.work->>'phase','business_id',c.business_id,
    'cycle_status',c.status,'step_failures',c.step_failures,'summary',c.summary,'failure_samples',c.failure_samples)
  FROM private.billing_overdue_cycles c
  WHERE c.started_at>=p_monitoring_since AND (coalesce((c.summary->>'failed')::integer,0)>0
   OR (c.status='running' AND (c.step_failures>=3 OR c.started_at<now()-interval '26 hours'
    OR (c.next_attempt_at<now()-interval '10 minutes' AND coalesce(c.lease_until,c.updated_at)<now()-interval '10 minutes'))));
$function$$definition$,'__EXISTING_ARGUMENTS__',existing_args);
END $migration$
;
CREATE OR REPLACE FUNCTION private.cleanup_logs_and_rate_limits()
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
 SET statement_timeout TO '12s'
AS $function$
  DELETE FROM private.billing_overdue_cycles c WHERE status='completed' AND completed_at<now()-interval '30 days'
    AND NOT EXISTS(SELECT 1 FROM private.monitor_occurrences m WHERE m.case_key='billing_overdue_cycle:'||c.id::text AND m.status='open');

  DELETE FROM private.storage_worker_runs WHERE dispatched_at<now()-interval '30 days';
  DELETE FROM public.storage_delete_queue WHERE status IN ('succeeded','skipped')
    AND finished_at<now()-interval '30 days';

  DELETE FROM public.notifications_logs
  WHERE created_at < now() - interval '60 days';

  DELETE FROM private.signup_confirmation_jobs WHERE status IN ('accepted','canceled','dead_letter')
    AND finished_at < now()-interval '30 days';

  DELETE FROM public.auth_email_logs
  WHERE created_at < now() - interval '90 days';

  DELETE FROM private.partner_request_controls
  WHERE updated_at < now() - interval '30 days';

  DELETE FROM private.username_holds WHERE hold_until <= now();

  DELETE FROM private.rate_limits
  WHERE window_start < now() - interval '2 days';

  DELETE FROM private.billing_worker_runs
  WHERE dispatched_at < now() - interval '90 days';

  WITH expired AS (
    DELETE FROM private.gallery_upload_slots
    WHERE expires_at <= now()
    RETURNING business_id, id
  )
  INSERT INTO public.storage_delete_queue (bucket, path)
  SELECT 'galleries', business_id::text || '/' || id::text || '.webp' FROM expired
  ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;

  DELETE FROM private.gallery_upload_slots
  WHERE expires_at IS NULL
    AND quota_date < (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1;
$function$
;
CREATE OR REPLACE FUNCTION private.refresh_domain_monitor_recovery()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE changed integer;
BEGIN
 UPDATE private.monitor_occurrences m SET status='resolved',resolved_at=clock_timestamp(),
  resolution_source='automatic',resolution_outcome='source_recovery_confirmed',resolution_note=NULL,
  latest_signal=coalesce(m.latest_signal,'{}')||jsonb_build_object('recovered_at',clock_timestamp())
 WHERE m.status='open'
  AND (m.email_status='accepted' OR (m.email_status='pending' AND m.email_last_attempt_at IS NULL))
  AND (
   (m.case_key LIKE 'notification:%' AND EXISTS(SELECT 1 FROM public.notifications_logs n
     WHERE m.case_key='notification:'||n.id::text AND n.status IN ('sent','skipped')))
   OR (m.case_key LIKE 'auth_email:%' AND EXISTS(SELECT 1 FROM public.auth_email_logs a
     WHERE a.status='sent' AND nullif(a.metadata->>'signup_job_id','') IS NULL
       AND (m.case_key='auth_email:'||private.auth_email_message_key(a.request_id,a.metadata)
         OR EXISTS(SELECT 1 FROM public.auth_email_logs old_log
           WHERE m.case_key='auth_email:'||old_log.id::text
             AND private.auth_email_message_key(old_log.request_id,old_log.metadata)=
               private.auth_email_message_key(a.request_id,a.metadata)))))
   OR (m.case_key LIKE 'provider_sync:%' AND EXISTS(SELECT 1 FROM public.business_subscriptions bs
     WHERE bs.provider_sync_status='synced' AND m.evidence->>'subscription_id'=bs.id::text
       AND bs.provider_sync_synced_at>=m.opened_at))
   OR (m.case_key LIKE 'billing_worker:%' AND EXISTS(SELECT 1 FROM private.billing_worker_runs r
     WHERE m.case_key='billing_worker:'||r.id::text AND r.worker_completed_at IS NOT NULL
       AND r.dispatched_at>=now()-interval '90 days'
       AND NOT EXISTS(SELECT 1 FROM private.billing_worker_monitor_signals('-infinity'::timestamptz) s WHERE s.case_key=m.case_key)))
  );
 GET DIAGNOSTICS changed=ROW_COUNT;
 UPDATE private.monitor_occurrences m SET status='resolved',resolved_at=clock_timestamp(),
  resolution_source='automatic',resolution_outcome='daily_overdue_cycle_completed'
 WHERE m.status='open' AND m.case_key LIKE 'billing_overdue_cycle:%'
  AND (m.email_status='accepted' OR (m.email_status='pending' AND m.email_last_attempt_at IS NULL))
  AND EXISTS(SELECT 1 FROM private.billing_overdue_cycles c WHERE m.case_key='billing_overdue_cycle:'||c.id::text
   AND c.status='completed' AND coalesce((c.summary->>'failed')::integer,0)=0);
 RETURN changed;
END $function$
;

DO $$ DECLARE enabled boolean:=private.overdue_scan_enabled();j bigint;
BEGIN
 j:=cron.schedule('continue-overdue-subscription-scan','* * * * *','SELECT private.resume_due_overdue_scans();');
 PERFORM cron.alter_job(j,active:=enabled);
 INSERT INTO private.routine_monitor_policies(routine_name,display_name,monitoring_enabled,failure_threshold,max_success_age,max_run_age)
 VALUES('continue-overdue-subscription-scan','Continuidade da checagem financeira',enabled,3,interval '10 minutes',interval '2 minutes');
END $$;
COMMENT ON FUNCTION private.billing_worker_monitor_signals(timestamptz) IS 'Supervises dispatches, stage failures and logical daily-review completion. A successful slice is not relabeled as a completed daily cycle.';
COMMENT ON FUNCTION private.cleanup_logs_and_rate_limits() IS 'Existing daily retention plus thirty-day completed overdue-review state; open incident evidence prevents premature cycle deletion.';
