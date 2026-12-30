CREATE OR REPLACE FUNCTION private.reconcile_stale_billing_checkout_sessions(p_business_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '10s'
AS $function$
declare
  v_uncertain_count integer := 0;
  v_expired_count integer := 0;
begin
  with stale_candidates as materialized (
    select c.id from public.billing_checkout_sessions c where c.status='creating'
    and c.metadata ? 'provider_request_started_at'
    and (c.metadata->>'provider_request_started_at')::timestamptz<=now()-interval '8 minutes'
    and c.expires_at>now() and (p_business_id is null or c.business_id=p_business_id)
    order by c.expires_at,c.id limit 200 for update skip locked
  ), stale as (
    update public.billing_checkout_sessions
       set status = 'unknown',
           last_error = coalesce(last_error, 'checkout_provider_request_interrupted'),
           updated_at = now()
     where id in (select id from stale_candidates)
       and status = 'creating'
       and metadata ? 'provider_request_started_at'
       and (metadata ->> 'provider_request_started_at')::timestamptz <= now() - interval '8 minutes'
       and expires_at > now()
       and (p_business_id is null or business_id = p_business_id)
     returning id, business_id, subscription_id, provider, provider_customer_id,
               provider_subscription_id, last_error, metadata
  ), logged as (
    insert into public.billing_events (
      business_id, subscription_id, provider, provider_event_id, event_type,
      provider_customer_id, provider_subscription_id, provider_status, payload,
      checkout_session_id, event_origin, processed_at, processing_error
    )
    select s.business_id, s.subscription_id, s.provider, 'checkout_error:' || s.id,
           'CHECKOUT_CREATE_UNCERTAIN', s.provider_customer_id,
           s.provider_subscription_id, 'unknown',
           jsonb_build_object('reason', 'provider_request_interrupted',
                              'provider_request_started_at', s.metadata ->> 'provider_request_started_at'),
           s.id, 'internal', now(), s.last_error
      from stale s
    on conflict (provider, provider_event_id) do nothing
    returning 1
  )
  select count(*) into v_uncertain_count from stale;

  with expired_candidates as materialized (
    select c.id from public.billing_checkout_sessions c where c.status in ('creating','active','unknown')
    and c.expires_at<=now() and (p_business_id is null or c.business_id=p_business_id)
    order by c.expires_at,c.id limit 200 for update skip locked
  ), expired as (
    update public.billing_checkout_sessions
       set status = case
             when status = 'creating' and not (metadata ? 'provider_request_started_at') then 'failed'
             else 'expired'
           end,
           last_error = case
             when status = 'creating' and metadata ? 'provider_request_started_at'
               then coalesce(last_error, 'checkout_creation_result_unconfirmed')
             when status = 'creating'
               then coalesce(last_error, 'checkout_creation_timeout')
             else last_error
           end,
           updated_at = now()
     where id in (select id from expired_candidates)
       and status in ('creating', 'active', 'unknown')
       and expires_at <= now()
       and (p_business_id is null or business_id = p_business_id)
     returning id, business_id, subscription_id, provider, provider_customer_id,
               provider_subscription_id, status, last_error, metadata
  ), logged as (
    insert into public.billing_events (
      business_id, subscription_id, provider, provider_event_id, event_type,
      provider_customer_id, provider_subscription_id, provider_status, payload,
      checkout_session_id, event_origin, processed_at, processing_error
    )
    select e.business_id, e.subscription_id, e.provider, 'checkout_timeout:' || e.id,
           case when e.status = 'failed' then 'CHECKOUT_CREATE_TIMEOUT' else 'CHECKOUT_EXPIRED' end,
           e.provider_customer_id, e.provider_subscription_id, e.status,
           jsonb_build_object('reason', 'expired_by_billing_lifecycle', 'session_id', e.id),
           e.id, 'internal', now(), e.last_error
      from expired e
    union all
    select e.business_id, e.subscription_id, e.provider, 'checkout_error:' || e.id,
           'CHECKOUT_CREATE_UNCERTAIN', e.provider_customer_id,
           e.provider_subscription_id, 'unknown',
           jsonb_build_object('reason', 'provider_request_outcome_unconfirmed_at_expiry',
                              'provider_request_started_at', e.metadata ->> 'provider_request_started_at'),
           e.id, 'internal', now(), e.last_error
      from expired e
     where e.metadata ? 'provider_request_started_at'
       and e.status = 'expired'
    on conflict (provider, provider_event_id) do nothing
    returning 1
  )
  select count(*) into v_expired_count from expired;

  return jsonb_build_object(
    'unknown_sessions', v_uncertain_count,
    'expired_sessions', v_expired_count
  );
end;
$function$
;
COMMENT ON FUNCTION private.reconcile_stale_billing_checkout_sessions(uuid) IS 'Reconciles at most 200 uncertain and 200 expired checkout sessions per invocation. Preserves business scope, original lifecycle states and unique audit events; SKIP LOCKED prevents overlapping cleanup workers.';
CREATE INDEX checkout_lifecycle_due_idx ON public.billing_checkout_sessions(expires_at,id) WHERE status IN ('creating','active','unknown');
COMMENT ON INDEX public.checkout_lifecycle_due_idx IS 'Selects bounded checkout lifecycle candidates without scanning terminal session history.';
