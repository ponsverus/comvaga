-- Keep domain evidence at its source. No new cron, table, or external action.
SET LOCAL lock_timeout='5s';
LOCK TABLE public.business_subscriptions IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.business_subscriptions WHERE provider_sync_status='processing') THEN
  RAISE EXCEPTION 'provider_sync_inflight_retry_migration';
 END IF;
END $$;
ALTER TABLE public.business_subscriptions
 ADD COLUMN provider_sync_started_at timestamptz,
 ADD COLUMN provider_sync_uncertain_count integer NOT NULL DEFAULT 0 CHECK(provider_sync_uncertain_count>=0);
COMMENT ON COLUMN public.business_subscriptions.provider_sync_started_at IS
 'Actual start of the current provider-sync claim; a batch reservation alone is not an attempt.';
COMMENT ON COLUMN public.business_subscriptions.provider_sync_uncertain_count IS
 'Started claims whose lease expired without a result in the current sync request. Separate from confirmed failures; retries remain enabled.';
ALTER TABLE private.monitor_occurrences ADD COLUMN latest_signal jsonb;
COMMENT ON COLUMN private.monitor_occurrences.latest_signal IS
 'Latest observed rule and evidence for an episode. Initial email payload and delivery identity remain frozen after the first send attempt.';

CREATE OR REPLACE FUNCTION private.observe_monitor_signal(p_key text,p_rule text,p_business uuid,p_evidence jsonb)
RETURNS void LANGUAGE sql SET search_path='' AS $$
 INSERT INTO private.monitor_occurrences AS m(case_key,rule_code,business_id,evidence,latest_signal)
 VALUES(p_key,p_rule,p_business,p_evidence,jsonb_build_object('rule_code',p_rule,'evidence',p_evidence,'observed_at',clock_timestamp()))
 ON CONFLICT(case_key) DO UPDATE SET last_seen_at=clock_timestamp(),
  latest_signal=excluded.latest_signal,
  rule_code=CASE WHEN m.email_last_attempt_at IS NULL THEN excluded.rule_code ELSE m.rule_code END,
  evidence=CASE WHEN m.email_last_attempt_at IS NULL THEN excluded.evidence ELSE m.evidence END
 WHERE m.status='open'
  AND NOT (coalesce(m.latest_signal->>'rule_code',m.rule_code) IN ('reactivation_failed','cancel_db_sync_failed')
    AND excluded.rule_code NOT IN ('reactivation_failed','cancel_db_sync_failed'));
$$;
COMMENT ON FUNCTION private.observe_monitor_signal(text,text,uuid,jsonb) IS
 'Observe one existing episode without replacing an in-flight or uncertain email claim, idempotency key, or frozen payload.';

CREATE OR REPLACE FUNCTION private.reset_provider_sync_observation()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN
 IF NEW.provider_sync_requested_at IS DISTINCT FROM OLD.provider_sync_requested_at
 OR NEW.provider_sync_operation IS DISTINCT FROM OLD.provider_sync_operation THEN
  NEW.provider_sync_started_at:=NULL; NEW.provider_sync_uncertain_count:=0;
 END IF;
 IF NEW.provider_sync_status='synced' THEN NEW.provider_sync_started_at:=NULL; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reset_provider_sync_observation BEFORE UPDATE OF provider_sync_requested_at,provider_sync_operation,provider_sync_status
 ON public.business_subscriptions FOR EACH ROW EXECUTE FUNCTION private.reset_provider_sync_observation();
COMMENT ON FUNCTION private.reset_provider_sync_observation() IS
 'Scope execution observations to a single provider-sync request; successful completion clears the live start marker.';
COMMENT ON TRIGGER reset_provider_sync_observation ON public.business_subscriptions IS
 'Reset sync observations for a new operation or request, preserving counters during ordinary retries.';

CREATE OR REPLACE FUNCTION public.claim_subscription_provider_syncs(p_worker_secret text, p_worker_id text, p_limit integer DEFAULT 10)
 RETURNS SETOF business_subscriptions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
begin
  if nullif(trim(coalesce(p_worker_secret, '')), '') is null
     or not exists (
       select 1
       from vault.decrypted_secrets s
       where s.name = 'BILLING_WORKER_SECRET'
         and s.decrypted_secret = p_worker_secret
     ) then
    raise exception 'invalid_worker_secret';
  end if;

  return query
  with candidates as (
    select bs.id
    from public.business_subscriptions bs
    where lower(coalesce(bs.provider, '')) = 'asaas'
      and nullif(trim(coalesce(bs.provider_sync_provider_subscription_id, bs.provider_subscription_id, '')), '') is not null
      and bs.provider_sync_operation in ('apply_downgrade', 'restore_current_plan_value')
      and (
        (
          bs.provider_sync_status in ('pending', 'retryable')
          and bs.provider_sync_attempts < 8
          and coalesce(bs.provider_sync_next_attempt_at, bs.provider_sync_requested_at, bs.updated_at) <= now()
        )
        or (
          bs.provider_sync_status = 'processing'
          and bs.provider_sync_locked_at < now() - interval '5 minutes'
        )
      )
    order by coalesce(bs.provider_sync_next_attempt_at, bs.provider_sync_requested_at, bs.updated_at), bs.id
    limit least(greatest(coalesce(p_limit, 10), 1), 25)
    for update skip locked
  )
  update public.business_subscriptions bs
     set provider_sync_status = 'processing',
         provider_sync_attempts = case
           when bs.provider_sync_status='processing' and bs.provider_sync_started_at is not null
             then greatest(bs.provider_sync_attempts-1,0)
           else bs.provider_sync_attempts end,
         provider_sync_uncertain_count=least(2147483647::bigint,
           bs.provider_sync_uncertain_count::bigint+case when bs.provider_sync_status='processing'
             and bs.provider_sync_started_at is not null then 1 else 0 end)::integer,
         provider_sync_started_at=null,
         provider_sync_locked_at = now(),
         provider_sync_locked_by = left(coalesce(nullif(trim(p_worker_id), ''), 'subscription-sync-worker'), 200),
         provider_sync_next_attempt_at = null,
         provider_sync_last_error = null,
         updated_at = now()
    from candidates c
   where bs.id = c.id
   returning bs.*;
end;
$function$;

CREATE OR REPLACE FUNCTION public.begin_subscription_provider_sync(p_subscription_id uuid, p_expected_operation text, p_worker_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '5s'
AS $function$
declare
  v_subscription public.business_subscriptions%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_required';
  end if;

  update public.business_subscriptions bs
     set provider_sync_status = 'processing',
         provider_sync_attempts = provider_sync_attempts + 1,
         provider_sync_locked_at = now(),
         provider_sync_started_at = now(),
         provider_sync_locked_by = left(coalesce(nullif(trim(p_worker_id), ''), 'subscription-sync-immediate'), 200),
         provider_sync_next_attempt_at = null,
         provider_sync_last_error = null,
         updated_at = now()
   where bs.id = p_subscription_id
     and bs.provider_sync_operation = p_expected_operation
     and (bs.provider_sync_status in ('pending','retryable')
       or (bs.provider_sync_status='processing' and bs.provider_sync_started_at is null
         and bs.provider_sync_locked_by=p_worker_id and bs.provider_sync_locked_at>=now()-interval '5 minutes'))
     and bs.provider_sync_attempts < 8
     and (bs.provider_sync_status='processing' or coalesce(bs.provider_sync_next_attempt_at,now())<=now())
   returning * into v_subscription;

  if v_subscription.id is not null then
    return to_jsonb(v_subscription) || jsonb_build_object('started', true);
  end if;

  select *
    into v_subscription
    from public.business_subscriptions
   where id = p_subscription_id;

  if v_subscription.id is null then
    raise exception 'subscription_not_found';
  end if;

  return to_jsonb(v_subscription) || jsonb_build_object('started', false);
end;
$function$;

DROP FUNCTION public.finish_subscription_provider_sync(uuid,text,jsonb);

CREATE OR REPLACE FUNCTION public.finish_subscription_provider_sync(p_subscription_id uuid, p_expected_operation text DEFAULT NULL::text, p_provider_payload jsonb DEFAULT '{}'::jsonb, p_worker_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '5s'
AS $function$
declare
  v_subscription public.business_subscriptions%rowtype;
  v_operation text;
  v_target_plan_code text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_required';
  end if;

  select *
    into v_subscription
    from public.business_subscriptions
   where id = p_subscription_id
   for update;

  if v_subscription.id is null then
    raise exception 'subscription_not_found';
  end if;

  if p_worker_id is null or (v_subscription.provider_sync_status<>'processing'
     or v_subscription.provider_sync_locked_by is distinct from p_worker_id
     or v_subscription.provider_sync_started_at is null) then
    return jsonb_build_object('subscription_id',v_subscription.id,'provider_sync_stale',true,
      'provider_sync_finished',false,'provider_sync_retry_scheduled',false);
  end if;

  if p_expected_operation is not null
     and v_subscription.provider_sync_operation is distinct from p_expected_operation then
    return private.get_business_billing_status_internal(v_subscription.business_id)
      || jsonb_build_object('subscription_id', v_subscription.id, 'provider_sync_finished', false, 'provider_sync_stale', true);
  end if;

  v_operation := v_subscription.provider_sync_operation;
  v_target_plan_code := v_subscription.provider_sync_target_plan_code;

  update public.business_subscriptions
     set provider_sync_status = 'synced',
         provider_sync_operation = null,
         provider_sync_target_plan_code = null,
         provider_sync_target_plan_name = null,
         provider_sync_target_price_cents = null,
         provider_sync_provider_subscription_id = null,
         provider_sync_next_attempt_at = null,
         provider_sync_last_error = null,
         provider_sync_synced_at = now(),
         provider_sync_started_at = null,
         provider_sync_locked_at = null,
         provider_sync_locked_by = null,
         metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
           'last_provider_sync',
           jsonb_build_object(
             'operation', v_operation,
             'target_plan_code', v_target_plan_code,
             'synced_at', now(),
             'provider_payload', coalesce(p_provider_payload, '{}'::jsonb)
           )
         ),
         updated_at = now()
   where id = v_subscription.id
   returning * into v_subscription;

  return private.get_business_billing_status_internal(v_subscription.business_id)
    || jsonb_build_object('subscription_id', v_subscription.id, 'provider_sync_finished', true);
end;
$function$;

REVOKE ALL ON FUNCTION public.finish_subscription_provider_sync(uuid,text,jsonb,text) FROM PUBLIC,anon,authenticated;

GRANT EXECUTE ON FUNCTION public.finish_subscription_provider_sync(uuid,text,jsonb,text) TO service_role;

DROP FUNCTION public.retry_subscription_provider_sync(uuid,text,text,integer);

CREATE OR REPLACE FUNCTION public.retry_subscription_provider_sync(p_subscription_id uuid, p_error text, p_expected_operation text, p_retry_after_seconds integer, p_worker_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '5s'
AS $function$
declare
  v_subscription public.business_subscriptions%rowtype;
  v_delay_seconds integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_required';
  end if;

  select *
    into v_subscription
    from public.business_subscriptions
   where id = p_subscription_id
   for update;

  if v_subscription.id is null then
    raise exception 'subscription_not_found';
  end if;

  if p_worker_id is null or (v_subscription.provider_sync_status<>'processing'
     or v_subscription.provider_sync_locked_by is distinct from p_worker_id
     or v_subscription.provider_sync_started_at is null) then
    return jsonb_build_object('subscription_id',v_subscription.id,'provider_sync_stale',true,
      'provider_sync_finished',false,'provider_sync_retry_scheduled',false);
  end if;

  if p_expected_operation is not null
     and v_subscription.provider_sync_operation is distinct from p_expected_operation then
    return private.get_business_billing_status_internal(v_subscription.business_id)
      || jsonb_build_object('subscription_id', v_subscription.id, 'provider_sync_retry_scheduled', false, 'provider_sync_stale', true);
  end if;

  v_delay_seconds := least(
    86400,
    greatest(
      least(
        3600,
        (60 * power(2::numeric, greatest(v_subscription.provider_sync_attempts - 1, 0)))::integer
      ),
      coalesce(p_retry_after_seconds, 0)
    )
  );

  update public.business_subscriptions
     set provider_sync_status = case
           when provider_sync_attempts >= 8 then 'failed'
           else 'retryable'
         end,
         provider_sync_last_error = left(coalesce(nullif(trim(p_error), ''), 'provider_sync_failed'), 2000),
         provider_sync_next_attempt_at = case
           when provider_sync_attempts >= 8 then null
           else now() + make_interval(secs => v_delay_seconds)
         end,
         provider_sync_started_at = null,
         provider_sync_locked_at = null,
         provider_sync_locked_by = null,
         updated_at = now()
   where id = v_subscription.id
   returning * into v_subscription;

  return private.get_business_billing_status_internal(v_subscription.business_id)
    || jsonb_build_object(
      'subscription_id', v_subscription.id,
      'provider_sync_retry_scheduled', v_subscription.provider_sync_status <> 'failed',
      'provider_sync_dead_letter', v_subscription.provider_sync_status = 'failed'
    );
end;
$function$;

REVOKE ALL ON FUNCTION public.retry_subscription_provider_sync(uuid,text,text,integer,text) FROM PUBLIC,anon,authenticated;

GRANT EXECUTE ON FUNCTION public.retry_subscription_provider_sync(uuid,text,text,integer,text) TO service_role;

CREATE OR REPLACE FUNCTION private.auth_email_message_key(p_request uuid,p_metadata jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(nullif(p_metadata->>'message_id',''),p_request::text||':'||coalesce(p_metadata->>'message_index',''));
$$;
COMMENT ON FUNCTION private.auth_email_message_key(uuid,jsonb) IS
 'Stable provider-message identity for Auth retries; older logs fall back to request and message index, without exposing tokens or addresses.';
CREATE INDEX auth_email_logs_message_identity_idx ON public.auth_email_logs
 (private.auth_email_message_key(request_id,metadata),created_at DESC)
 WHERE nullif(metadata->>'signup_job_id','') IS NULL;

CREATE OR REPLACE FUNCTION private.auth_email_monitor_signals()
RETURNS TABLE(case_key text,rule_code text,business_id uuid,evidence jsonb)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH latest AS (
  SELECT DISTINCT ON(private.auth_email_message_key(a.request_id,a.metadata))
   private.auth_email_message_key(a.request_id,a.metadata) AS message_key,a.*
  FROM public.auth_email_logs a
  WHERE nullif(a.metadata->>'signup_job_id','') IS NULL
   AND a.created_at>=now()-interval '90 days'
  ORDER BY private.auth_email_message_key(a.request_id,a.metadata),a.created_at DESC,a.id DESC
 )
 SELECT 'auth_email:'||a.message_key,
  CASE WHEN a.status='received' THEN 'auth_email_unconfirmed' ELSE 'auth_email_error' END,
  null::uuid,jsonb_build_object('message_id',a.message_key,'log_id',a.id,'action',a.action_type,
   'error_code',a.error_code,'observed_status',a.status)
 FROM latest a WHERE (a.status IN ('provider_error','internal_error')
   OR (a.status='received' AND a.created_at<now()-interval '15 minutes'))
  AND NOT EXISTS(SELECT 1 FROM public.auth_email_logs ok
   WHERE private.auth_email_message_key(ok.request_id,ok.metadata)=a.message_key
    AND nullif(ok.metadata->>'signup_job_id','') IS NULL AND ok.status='sent');
$$;
COMMENT ON FUNCTION private.auth_email_monitor_signals() IS
 'One Auth message episode across hook retries, excluding initial-signup jobs; overdue received entries mean unknown outcome, not proven rejection.';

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
  ) s
  order by s.case_key, s.priority desc;
$function$;

CREATE OR REPLACE FUNCTION public.record_monitor_verification_failure(p_business_id uuid, p_kind text, p_request_id uuid, p_failure_kind text, p_error text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_count integer;
  v_rule text;
  v_key text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service_role_required';
  end if;
  if p_business_id is null or p_request_id is null then
    raise exception 'monitor_request_identity_required';
  end if;
  if p_failure_kind not in ('provider_unavailable', 'local_reconciliation_failed') then
    raise exception 'monitor_failure_kind_invalid';
  end if;
  if p_kind = 'reactivation' then
    update public.business_subscriptions
       set reactivation_verification_failures =
             case when reactivation_verification_failure_kind = p_failure_kind
               then least(reactivation_verification_failures + 1, 2) else 1 end,
           reactivation_verification_failure_kind = p_failure_kind,
           reactivation_verification_last_error = left(coalesce(p_error, 'unavailable'), 160)
     where business_id = p_business_id and reactivation_request_id = p_request_id
    returning reactivation_verification_failures into v_count;
    v_key := 'reactivation:' || p_request_id::text;
  elsif p_kind = 'cancel' then
    update public.business_subscriptions
       set cancel_verification_failures =
             case when cancel_verification_failure_kind = p_failure_kind
               then least(cancel_verification_failures + 1, 2) else 1 end,
           cancel_verification_failure_kind = p_failure_kind,
           cancel_verification_last_error = left(coalesce(p_error, 'unavailable'), 160)
     where business_id = p_business_id and billing_action_kind = 'cancel'
       and billing_action_request_id = p_request_id
    returning cancel_verification_failures into v_count;
    v_key := 'cancel:' || p_request_id::text;
  else
    raise exception 'monitor_request_kind_invalid';
  end if;
  v_rule := p_kind || '_' || case p_failure_kind
    when 'provider_unavailable' then 'verification_unavailable'
    else 'reconciliation_failed' end;

  if v_count >= 2 then
    perform private.observe_monitor_signal(v_key,v_rule,p_business_id,
      jsonb_build_object('request_id',p_request_id,'failed_checks',v_count,
        'failure_kind',p_failure_kind,'last_error',left(coalesce(p_error,'unavailable'),160),'checked_at',now()));
  end if;
  return coalesce(v_count, 0);
end;
$function$;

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
    if coalesce((v_row->>'recovery_enabled')::boolean,false) and v_row->>'retry_stopped_at' is null then return new; end if;
    v_key := 'notification:' || (v_row->>'id');
    v_rule := 'notification_error';
    v_evidence := jsonb_build_object('log_id', v_row->'id', 'event', v_row->'event');
  elsif tg_table_name='auth_email_logs' then
    -- Auth signals are reconciled from the whole message group by the existing fiscal.
    return new;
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

  perform private.observe_monitor_signal(v_key,v_rule,v_business_id,v_evidence);
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION private.billing_worker_monitor_signals()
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
  ) r
  where r.issue_code is not null;
$function$;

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
       AND NOT EXISTS(SELECT 1 FROM private.billing_worker_monitor_signals() s WHERE s.case_key=m.case_key)))
  );
 GET DIAGNOSTICS changed=ROW_COUNT; RETURN changed;
END $$;
COMMENT ON FUNCTION private.refresh_domain_monitor_recovery() IS
 'Close supported domain episodes only on source proof, preserving uncertain or in-flight email delivery and retained incident evidence.';

CREATE OR REPLACE FUNCTION private.scan_monitor_occurrences()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_changed integer:=0;
  signal record;
  v_routine_changed integer;
  v_url text;
  v_secret text;
begin
  v_routine_changed:=private.refresh_routine_monitoring();
  perform private.refresh_storage_delete_queue();
  v_routine_changed:=v_routine_changed+private.refresh_storage_worker_monitoring();
  perform private.refresh_billing_worker_runs();
  perform private.refresh_asaas_quota_monitoring();
  for signal in
    select * from private.monitor_active_signals()
    union all select * from private.billing_worker_monitor_signals()
  loop
    perform private.observe_monitor_signal(signal.case_key,signal.rule_code,signal.business_id,signal.evidence);
    v_changed:=v_changed+1;
  end loop;
  v_changed:=v_changed+private.refresh_domain_monitor_recovery();

  if exists (
    select 1 from private.monitor_occurrences m
    where m.status = 'open'
      and (m.email_status = 'pending'
        or (m.email_status = 'sending'
          and m.email_last_attempt_at < now() - interval '10 minutes'))
  ) then
    select decrypted_secret into v_url
    from vault.decrypted_secrets where name = 'SUPABASE_PROJECT_URL';
    select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'BILLING_WORKER_SECRET';
    if nullif(v_url, '') is null or nullif(v_secret, '') is null then
      raise exception 'monitor_dispatch_configuration_missing';
    end if;
    perform net.http_post(
      url := rtrim(v_url, '/') || '/functions/v1/monitor-protections',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-billing-worker-secret', v_secret
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  end if;
  return v_changed+v_routine_changed;
end;
$function$;

REVOKE ALL ON FUNCTION private.observe_monitor_signal(text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION private.reset_provider_sync_observation() FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION private.auth_email_message_key(uuid,jsonb) FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION private.auth_email_monitor_signals() FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION private.refresh_domain_monitor_recovery() FROM PUBLIC,anon,authenticated;

GRANT EXECUTE ON FUNCTION private.auth_email_message_key(uuid,jsonb) TO service_role;

COMMENT ON FUNCTION public.claim_subscription_provider_syncs(text,text,integer) IS 'Reserve due sync rows; expired started claims count as uncertain, never as proven failures. Unstarted reservations consume no attempt.';

COMMENT ON FUNCTION public.begin_subscription_provider_sync(uuid,text,text) IS 'Start an immediate sync or a matching reserved item, consuming one actual attempt under its worker identity.';

COMMENT ON FUNCTION public.finish_subscription_provider_sync(uuid,text,jsonb,text) IS 'Confirm provider sync only for the current started worker identity; stale or missing owners cannot overwrite newer work.';

COMMENT ON FUNCTION public.retry_subscription_provider_sync(uuid,text,text,integer,text) IS 'Schedule bounded retry after a current-worker error; preserve provider rate-limit backoff and reject stale results.';

COMMENT ON FUNCTION private.billing_worker_monitor_signals() IS 'Inspect actual completion and internal stage failures before transport results. Partial failures remain reviewable even when HTTP is 200.';

COMMENT ON FUNCTION public.record_monitor_verification_failure(uuid,text,uuid,text,text) IS 'Track two verification failures for the current request and category, preserving the episode email owner and idempotency key when the category changes.';

COMMENT ON INDEX public.auth_email_logs_message_identity_idx IS 'Support Auth message correlation and recovery lookups without storing native tokens or duplicating the log source.';

NOTIFY pgrst, 'reload schema';
