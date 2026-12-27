-- Pre-feature monitor definitions, used to compare ordinary Auth failure behavior.
CREATE OR REPLACE FUNCTION private.capture_monitor_source_error()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_row jsonb := to_jsonb(new);
  v_key text;
  v_rule text;
  v_business_id uuid;
  v_evidence jsonb;
begin
  if tg_table_name = 'notifications_logs' and v_row->>'status' = 'error' then
    v_key := 'notification:' || (v_row->>'id');
    v_rule := 'notification_error';
    v_evidence := jsonb_build_object('log_id', v_row->'id', 'event', v_row->'event');
  elsif tg_table_name = 'auth_email_logs'
        and v_row->>'status' in ('provider_error', 'internal_error') then
    v_key := 'auth_email:' || (v_row->>'id');
    v_rule := 'auth_email_error';
    v_evidence := jsonb_build_object(
      'log_id', v_row->'id', 'action', v_row->'action_type',
      'error_code', v_row->'error_code'
    );
  elsif tg_table_name = 'billing_events'
        and v_row->>'event_type' = 'GATEWAY_CANCELED_DB_SYNC_FAILED' then
    v_key := 'cancel:' || coalesce(
      nullif(v_row->'payload'->>'billing_action_request_id', ''),
      v_row->>'id'
    );
    v_rule := 'cancel_db_sync_failed';
    v_business_id := (v_row->>'business_id')::uuid;
    v_evidence := jsonb_build_object(
      'event_id', v_row->'id',
      'provider_subscription_id', v_row->'provider_subscription_id',
      'error', left(coalesce(v_row->'payload'->>'error', v_row->>'processing_error', ''), 160)
    );
  elsif tg_table_name = 'billing_events'
        and v_row->>'event_type' = 'OWNER_SUBSCRIPTION_REACTIVATION_FAILED' then
    v_key := 'reactivation:' || coalesce(
      nullif(v_row->'payload'->>'request_id', ''),
      v_row->>'id'
    );
    v_rule := 'reactivation_failed';
    v_business_id := (v_row->>'business_id')::uuid;
    v_evidence := jsonb_build_object(
      'event_id', v_row->'id',
      'request_id', v_row->'payload'->>'request_id',
      'reason', left(coalesce(v_row->'payload'->>'reason', ''), 160)
    );
  else
    return new;
  end if;

  insert into private.monitor_occurrences (case_key, rule_code, business_id, evidence)
  values (v_key, v_rule, v_business_id, v_evidence)
  on conflict (case_key) do update
    set rule_code = excluded.rule_code,
        evidence = excluded.evidence,
        email_status = 'pending',
        email_idempotency_key = gen_random_uuid(),
        email_last_attempt_at = null,
        email_accepted_at = null,
        email_last_error = null,
        email_provider_id = null,
        email_claim_token = null,
        last_seen_at = now()
  where private.monitor_occurrences.status = 'open'
    and excluded.rule_code in ('cancel_db_sync_failed', 'reactivation_failed')
    and private.monitor_occurrences.rule_code <> excluded.rule_code
    and private.monitor_occurrences.rule_code not in ('cancel_db_sync_failed', 'reactivation_failed');
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.cleanup_logs_and_rate_limits()
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
 SET statement_timeout TO '12s'
AS $function$
  DELETE FROM public.notifications_logs
  WHERE created_at < now() - interval '60 days';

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
  ON CONFLICT (bucket, path) DO NOTHING;

  DELETE FROM private.gallery_upload_slots
  WHERE expires_at IS NULL
    AND quota_date < (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1;
$function$
;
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
    select 'notification:' || n.id::text, 'notification_error', null::uuid,
      jsonb_build_object('log_id', n.id, 'event', n.event), 10
    from public.notifications_logs n
    where n.status = 'error'

    union all
    select 'auth_email:' || a.id::text, 'auth_email_error', null::uuid,
      jsonb_build_object('log_id', a.id, 'action', a.action_type, 'error_code', a.error_code), 10
    from public.auth_email_logs a
    where a.status in ('provider_error', 'internal_error')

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
  ) s
  order by s.case_key, s.priority desc;
$function$
;