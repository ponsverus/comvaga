-- Alert only on runs dispatched after this rule becomes active.
-- Retained history remains available to authorized explicit diagnostic calls.
DO $migration$
DECLARE v_monitoring_since timestamptz:=clock_timestamp();
BEGIN
 DROP FUNCTION private.billing_worker_monitor_signals();
 EXECUTE format($definition$
CREATE OR REPLACE FUNCTION private.billing_worker_monitor_signals(p_monitoring_since timestamptz DEFAULT %L::timestamptz)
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
  where r.issue_code is not null;
$function$

$definition$,v_monitoring_since);

 UPDATE private.monitor_occurrences m SET status='resolved',resolved_at=clock_timestamp(),
  resolution_source='automatic',resolution_outcome='historical_run_excluded',resolution_note=NULL,
  latest_signal=coalesce(m.latest_signal,'{}'::jsonb)||jsonb_build_object('excluded_before',v_monitoring_since)
 FROM private.billing_worker_runs r
 WHERE m.case_key='billing_worker:'||r.id::text AND m.status='open'
  AND m.rule_code='billing_worker_partial_failure' AND r.dispatched_at<v_monitoring_since;
END
$migration$;
REVOKE ALL ON FUNCTION private.billing_worker_monitor_signals(timestamptz) FROM PUBLIC,anon,authenticated;
COMMENT ON FUNCTION private.billing_worker_monitor_signals(timestamptz) IS
 'Detect mature worker issues only for new runs. The default start is fixed at migration activation; an explicit older start is reserved for internal diagnostics, never the automatic alert scan.';

-- Recovery must examine the real result, not confuse exclusion with success.
CREATE OR REPLACE FUNCTION private.refresh_domain_monitor_recovery()
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $$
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
 GET DIAGNOSTICS changed=ROW_COUNT; RETURN changed;
END $$;
