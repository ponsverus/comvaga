-- Deployed pre-refinement functions for the disposable domain supervision fixture.
CREATE OR REPLACE FUNCTION private.resolve_monitor_from_subscription_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if old.reactivation_request_id is not null
     and new.reactivation_request_id is null
     and new.provider = 'asaas'
     and new.provider_status = 'ACTIVE'
     and new.status = 'active'
     and new.canceled_at is null
     and new.provider_status_source = 'asaas_api'
     and new.provider_status_confirmed_at >= old.reactivation_requested_at then
    update private.monitor_occurrences
       set status = 'resolved',
           resolved_at = now(),
           resolution_source = 'automatic',
           resolution_outcome = 'reactivation_completed',
           resolution_note = null
     where case_key = 'reactivation:' || old.reactivation_request_id::text
       and status = 'open'
       and rule_code in (
         'reactivation_verification_unavailable',
         'reactivation_reconciliation_failed'
       );
  end if;

  if old.billing_action_kind = 'cancel'
     and old.billing_action_request_id is not null
     and new.billing_action_request_id is null
     and new.provider = 'asaas' then
    if new.provider_status = 'DELETED'
       and new.canceled_at is not null then
      update private.monitor_occurrences
         set status = 'resolved',
             resolved_at = now(),
             resolution_source = 'automatic',
             resolution_outcome = 'canceled_and_synced',
             resolution_note = null
       where case_key = 'cancel:' || old.billing_action_request_id::text
         and status = 'open'
         and rule_code in (
           'cancel_verification_unavailable',
           'cancel_reconciliation_failed',
           'cancel_db_sync_failed'
         );
    elsif new.provider_status is distinct from 'DELETED'
       and new.billing_action_kind is null
       and new.provider_status_source = 'asaas_api'
       and new.provider_status_confirmed_at >= old.billing_action_started_at
       and new.metadata #>> '{last_billing_action_release,kind}' = 'cancel'
       and new.metadata #>> '{last_billing_action_release,reason}' =
           'provider_state_unchanged_after_reconciliation' then
      update private.monitor_occurrences
         set status = 'resolved',
             resolved_at = now(),
             resolution_source = 'automatic',
             resolution_outcome = 'not_deleted_reservation_released',
             resolution_note = null
       where case_key = 'cancel:' || old.billing_action_request_id::text
         and status = 'open'
         and rule_code in (
           'cancel_verification_unavailable',
           'cancel_reconciliation_failed'
         );
    end if;
  end if;
  return new;
end;
$function$
;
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
         provider_sync_locked_by = left(coalesce(nullif(trim(p_worker_id), ''), 'subscription-sync-immediate'), 200),
         provider_sync_next_attempt_at = null,
         provider_sync_last_error = null,
         updated_at = now()
   where bs.id = p_subscription_id
     and bs.provider_sync_operation = p_expected_operation
     and bs.provider_sync_status in ('pending', 'retryable')
     and bs.provider_sync_attempts < 8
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
$function$
;
CREATE OR REPLACE FUNCTION public.claim_monitor_email(p_worker_secret text)
 RETURNS TABLE(occurrence_id uuid, claim_token uuid, rule_code text, business_id uuid, evidence jsonb, opened_at timestamp with time zone, email_idempotency_key uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service_role_required';
  end if;
  if nullif(trim(coalesce(p_worker_secret, '')), '') is null
     or not exists (
       select 1 from vault.decrypted_secrets s
       where s.name = 'BILLING_WORKER_SECRET'
         and s.decrypted_secret = p_worker_secret
     ) then
    raise exception 'invalid_worker_secret';
  end if;
  return query
  with candidate as (
    select m.id
    from private.monitor_occurrences m
    where m.status = 'open'
      and (
        (m.email_status = 'pending'
          and (m.email_last_attempt_at is null
            or m.email_last_attempt_at < now() - interval '20 minutes'))
        or (m.email_status = 'sending'
          and m.email_last_attempt_at < now() - interval '10 minutes')
      )
    order by m.opened_at
    for update skip locked
    limit 1
  )
  update private.monitor_occurrences m
     set email_status = 'sending',
         email_last_attempt_at = now(),
         email_claim_token = gen_random_uuid()
    from candidate c
   where m.id = c.id
  returning m.id, m.email_claim_token, m.rule_code, m.business_id, m.evidence, m.opened_at, m.email_idempotency_key;
end;
$function$
;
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
           when bs.provider_sync_status = 'processing' then bs.provider_sync_attempts
           else bs.provider_sync_attempts + 1
         end,
         provider_sync_locked_at = now(),
         provider_sync_locked_by = left(coalesce(nullif(trim(p_worker_id), ''), 'subscription-sync-worker'), 200),
         provider_sync_next_attempt_at = null,
         provider_sync_last_error = null,
         updated_at = now()
    from candidates c
   where bs.id = c.id
   returning bs.*;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.finish_monitor_email(p_occurrence_id uuid, p_claim_token uuid, p_provider_id text, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_updated boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service_role_required';
  end if;
  if p_occurrence_id is null or p_claim_token is null
     or ((p_provider_id is null) = (p_error is null)) then
    raise exception 'invalid_monitor_email_result';
  end if;
  update private.monitor_occurrences
     set email_status = case when p_provider_id is not null then 'accepted' else 'pending' end,
         email_accepted_at = case when p_provider_id is not null then now() else null end,
         email_provider_id = p_provider_id,
         email_last_error = case when p_error is not null then left(p_error, 500) else null end,
         email_claim_token = null
   where id = p_occurrence_id
     and email_status = 'sending'
     and email_claim_token = p_claim_token
  returning true into v_updated;
  return coalesce(v_updated, false);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.finish_subscription_provider_sync(p_subscription_id uuid, p_expected_operation text DEFAULT NULL::text, p_provider_payload jsonb DEFAULT '{}'::jsonb)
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
$function$
;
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
    insert into private.monitor_occurrences (case_key, rule_code, business_id, evidence)
    values (v_key, v_rule, p_business_id,
      jsonb_build_object('request_id', p_request_id, 'failed_checks', v_count,
        'failure_kind', p_failure_kind,
        'last_error', left(coalesce(p_error, 'unavailable'), 160), 'checked_at', now()))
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
      and private.monitor_occurrences.rule_code <> excluded.rule_code
      and private.monitor_occurrences.rule_code not in
        ('reactivation_failed', 'cancel_db_sync_failed');
  end if;
  return coalesce(v_count, 0);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.retry_subscription_provider_sync(p_subscription_id uuid, p_error text, p_expected_operation text, p_retry_after_seconds integer)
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
$function$
;
CREATE FUNCTION private.get_business_billing_status_internal(uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
