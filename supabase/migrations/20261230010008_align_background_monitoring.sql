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
    where ((n.status='error' and (not n.recovery_enabled or n.retry_stopped_at is not null))
      or (n.recovery_enabled and n.retry_stopped_at is null and n.status in ('pending','error')
        and ((n.dispatch_claim_token is null and n.dispatch_next_attempt_at<now()-interval '15 minutes')
          or n.dispatch_lease_until<now()-interval '15 minutes')))
      AND ((n.status='error' AND (NOT n.recovery_enabled OR n.retry_stopped_at IS NOT NULL))
        OR (private.notification_recovery_stop_reason(n) IS NULL AND NOT EXISTS(SELECT 1 FROM private.external_service_cooldowns WHERE scope='notification_email' AND blocked_until>clock_timestamp())))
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
