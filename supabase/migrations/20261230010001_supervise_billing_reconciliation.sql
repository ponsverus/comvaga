ALTER TABLE private.billing_worker_runs DROP CONSTRAINT billing_worker_runs_source_check;
ALTER TABLE private.billing_worker_runs ADD CONSTRAINT billing_worker_runs_source_check CHECK(source IN ('hourly_cron','webhook_trigger','daily_overdue_cron','overdue_continuation','maintenance_continuation'));
CREATE OR REPLACE FUNCTION private.dispatch_billing_worker(p_source text, p_body jsonb, p_timeout_ms integer, p_billing_event_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_url text;
  v_secret text;
  v_run_id uuid := gen_random_uuid();
  v_request_id bigint;
begin
  if p_source not in ('hourly_cron', 'webhook_trigger', 'daily_overdue_cron','overdue_continuation','maintenance_continuation')
     or p_body is null or jsonb_typeof(p_body) <> 'object'
     or p_timeout_ms not between 1000 and 120000 then
    raise exception 'invalid_billing_worker_dispatch';
  end if;
  select nullif(trim(decrypted_secret), '') into v_url
    from vault.decrypted_secrets where name = 'SUPABASE_PROJECT_URL' limit 1;
  select nullif(trim(decrypted_secret), '') into v_secret
    from vault.decrypted_secrets where name = 'BILLING_WORKER_SECRET' limit 1;
  if v_url is null or v_secret is null then
    raise exception 'billing_worker_dispatch_configuration_missing';
  end if;
  v_request_id := net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/process-billing-events',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-billing-worker-secret', v_secret),
    body := p_body || jsonb_build_object('billing_worker_run_id', v_run_id),
    timeout_milliseconds := p_timeout_ms
  );
  if v_request_id is null then
    raise exception 'billing_worker_dispatch_request_id_missing';
  end if;
  insert into private.billing_worker_runs
    (id, source, billing_event_id, net_request_id, request_timeout_ms)
  values
    (v_run_id, p_source, p_billing_event_id, v_request_id, p_timeout_ms);
  return v_run_id;
end;
$function$
;
CREATE FUNCTION private.resume_due_billing_reconciliation() RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='process-billing-events' AND active) THEN RETURN; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('billing-maintenance-dispatch',0)) THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM private.external_service_cooldowns WHERE scope='asaas_background' AND blocked_until>clock_timestamp()) THEN RETURN; END IF;
 SELECT business_id INTO b FROM private.billing_reconciliation_jobs WHERE next_attempt_at<=clock_timestamp()
 AND (lease_until IS NULL OR lease_until<=clock_timestamp())
 AND (last_dispatched_at IS NULL OR last_dispatched_at<clock_timestamp()-interval '2 minutes')
 ORDER BY next_attempt_at,business_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND AND NOT EXISTS(SELECT 1 FROM public.billing_events WHERE event_origin IN ('webhook','reconciliation')
  AND ((processing_status IN ('pending','retryable') AND attempt_count<8 AND coalesce(next_attempt_at,received_at)<=clock_timestamp())
   OR (processing_status='processing' AND locked_at<clock_timestamp()-interval '5 minutes')))
 AND NOT EXISTS(SELECT 1 FROM public.business_subscriptions WHERE provider_sync_operation IS NOT NULL
   AND provider_sync_status IN ('pending','retryable') AND coalesce(provider_sync_next_attempt_at,provider_sync_requested_at)<=clock_timestamp()) THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM private.billing_worker_runs WHERE source='maintenance_continuation'
   AND dispatched_at>clock_timestamp()-interval '1 minute' AND worker_completed_at IS NULL) THEN RETURN; END IF;
 IF b IS NOT NULL THEN UPDATE private.billing_reconciliation_jobs SET last_dispatched_at=clock_timestamp() WHERE business_id=b; END IF;
 PERFORM private.dispatch_billing_worker('maintenance_continuation','{"run_reconciliation":true,"limit":20}'::jsonb,120000,NULL);
END $$;
REVOKE ALL ON FUNCTION private.resume_due_billing_reconciliation() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.resume_due_billing_reconciliation() IS 'Dispatches bounded business maintenance while due work exists. The minute check performs no provider call and respects parent schedule activation, cooldowns and active leases.';
CREATE OR REPLACE FUNCTION private.billing_worker_monitor_signals(p_monitoring_since timestamp with time zone DEFAULT '2026-12-28 21:29:49.271649+00'::timestamp with time zone)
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
    OR (c.next_attempt_at<now()-interval '10 minutes' AND coalesce(c.lease_until,c.updated_at)<now()-interval '10 minutes')))) UNION ALL
 SELECT 'billing_reconciliation:'||j.business_id::text||':'||coalesce(extract(epoch from j.last_success_at)::text,'initial'),
 'billing_worker_partial_failure',j.business_id,
 jsonb_build_object('source','business_reconciliation','phase',j.phase,'failed_checks',j.consecutive_failures,
 'last_success_at',j.last_success_at,'next_attempt_at',j.next_attempt_at,'error',j.last_error)
 FROM private.billing_reconciliation_jobs j
 WHERE EXISTS(SELECT 1 FROM cron.job WHERE jobname='process-billing-events' AND active)
 AND NOT EXISTS(SELECT 1 FROM public.business_subscriptions bs WHERE bs.business_id=j.business_id AND
   ((j.phase=2 AND bs.billing_action_kind='cancel' AND bs.cancel_verification_failures>=2)
    OR (j.phase=3 AND bs.reactivation_request_id IS NOT NULL AND bs.reactivation_verification_failures>=2)))
 AND (j.consecutive_failures>=3 OR (j.next_attempt_at<now()-interval '6 hours' AND coalesce(j.lease_until,j.next_attempt_at)<now()-interval '6 hours'))
;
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
   (m.evidence->>'source'='business_reconciliation' AND EXISTS(SELECT 1 FROM private.billing_reconciliation_jobs j WHERE j.business_id=m.business_id AND j.last_success_at>m.opened_at))
   OR (m.case_key LIKE 'notification:%' AND EXISTS(SELECT 1 FROM public.notifications_logs n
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
