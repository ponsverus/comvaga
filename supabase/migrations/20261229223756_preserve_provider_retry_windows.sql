-- Scoped provider pauses survive worker restarts; no payloads or recipient data are stored here.
CREATE TABLE private.external_service_cooldowns (
 scope text PRIMARY KEY CHECK(scope IN ('asaas_subscription_sync','monitor_email','storage_delete')),
 blocked_until timestamptz NOT NULL
);
ALTER TABLE private.external_service_cooldowns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.external_service_cooldowns FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE private.external_service_cooldowns IS 'One bounded row per external-work scope. Prevents workers from retrying before a provider pause expires; does not replace domain queues or their attempt history.';
COMMENT ON COLUMN private.external_service_cooldowns.scope IS 'Independent integration scope affected by the provider refusal.';
COMMENT ON COLUMN private.external_service_cooldowns.blocked_until IS 'Earliest allowed new attempt; overlapping pauses can only extend this deadline.';
CREATE FUNCTION private.defer_external_service(p_scope text,p_seconds integer) RETURNS void
 LANGUAGE sql SET search_path='' AS $$
 INSERT INTO private.external_service_cooldowns VALUES(p_scope,clock_timestamp()+make_interval(secs=>greatest(1,p_seconds)))
 ON CONFLICT(scope) DO UPDATE SET blocked_until=greatest(excluded.blocked_until,external_service_cooldowns.blocked_until);
$$;
REVOKE ALL ON FUNCTION private.defer_external_service(text,integer) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.defer_external_service(text,integer) IS 'Extends an integration pause without shortening an existing provider deadline.';

CREATE FUNCTION public.defer_subscription_provider_syncs(p_worker_id text,p_retry_after_seconds integer) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 IF p_retry_after_seconds IS NULL OR p_retry_after_seconds<1 THEN RAISE EXCEPTION 'invalid_retry_delay'; END IF;
 PERFORM private.defer_external_service('asaas_subscription_sync',p_retry_after_seconds);
 UPDATE public.business_subscriptions SET provider_sync_status='retryable',
  provider_sync_next_attempt_at=clock_timestamp()+make_interval(secs=>p_retry_after_seconds),
  provider_sync_locked_at=NULL,provider_sync_locked_by=NULL,updated_at=now()
 WHERE provider_sync_status='processing' AND provider_sync_started_at IS NULL
  AND provider_sync_locked_by=p_worker_id;
END $$;
REVOKE ALL ON FUNCTION public.defer_subscription_provider_syncs(text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.defer_subscription_provider_syncs(text,integer) TO service_role;
COMMENT ON FUNCTION public.defer_subscription_provider_syncs(text,integer) IS 'Pauses subscription-value sync after provider throttling and releases only this worker unstarted reservations without consuming attempts.';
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

  IF EXISTS(SELECT 1 FROM private.external_service_cooldowns WHERE scope='asaas_subscription_sync' AND blocked_until>clock_timestamp()) THEN RETURN; END IF;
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
         provider_sync_started_at = now(),
         provider_sync_locked_by = left(coalesce(nullif(trim(p_worker_id), ''), 'subscription-sync-immediate'), 200),
         provider_sync_next_attempt_at = null,
         provider_sync_last_error = null,
         updated_at = now()
   where bs.id = p_subscription_id
     and NOT EXISTS(SELECT 1 FROM private.external_service_cooldowns WHERE scope='asaas_subscription_sync' AND blocked_until>clock_timestamp())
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
$function$
;
ALTER TABLE private.monitor_occurrences ADD COLUMN email_next_attempt_at timestamptz;
COMMENT ON COLUMN private.monitor_occurrences.email_next_attempt_at IS 'Provider retry deadline for this alert delivery; does not create a new alert or change its idempotency key.';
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
      and coalesce(m.email_next_attempt_at,'-infinity'::timestamptz)<=clock_timestamp()
      and not exists(select 1 from private.external_service_cooldowns where scope='monitor_email' and blocked_until>clock_timestamp())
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
DROP FUNCTION public.finish_monitor_email(uuid,uuid,text,text);
CREATE OR REPLACE FUNCTION public.finish_monitor_email(p_occurrence_id uuid, p_claim_token uuid, p_provider_id text, p_error text, p_retry_after_seconds integer DEFAULT NULL)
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
  if p_retry_after_seconds is not null and p_retry_after_seconds<0 then raise exception 'invalid_retry_delay'; end if;
  update private.monitor_occurrences
     set email_status = case when p_provider_id is not null then 'accepted' else 'pending' end,
         email_accepted_at = case when p_provider_id is not null then now() else null end,
         email_provider_id = p_provider_id,
         email_last_error = case when p_error is not null then left(p_error, 500) else null end,
         email_next_attempt_at = case when p_provider_id is null then clock_timestamp()+make_interval(secs=>greatest(1200,coalesce(p_retry_after_seconds,0))) end,
         email_claim_token = null
   where id = p_occurrence_id
     and email_status = 'sending'
     and email_claim_token = p_claim_token
  returning true into v_updated;
  if coalesce(v_updated,false) and p_provider_id is null and p_retry_after_seconds is not null then
    perform private.defer_external_service('monitor_email',p_retry_after_seconds);
  end if;
  return coalesce(v_updated, false);
end;
$function$
;
REVOKE ALL ON FUNCTION public.finish_monitor_email(uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_monitor_email(uuid,uuid,text,text,integer) TO service_role;
COMMENT ON FUNCTION public.finish_monitor_email(uuid,uuid,text,text,integer) IS 'Fences alert delivery results and persists provider retry delays, preserving the original idempotency key.';
CREATE OR REPLACE FUNCTION public.claim_storage_delete(p_secret text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE q public.storage_delete_queue; token uuid;
BEGIN
 PERFORM private.assert_storage_worker(p_secret);
 IF EXISTS(SELECT 1 FROM private.external_service_cooldowns WHERE scope='storage_delete' AND blocked_until>clock_timestamp()) THEN RETURN NULL; END IF;
 PERFORM private.refresh_storage_delete_queue();
 SELECT * INTO q FROM public.storage_delete_queue WHERE status IN ('pending','uncertain')
  AND next_attempt_at<=now() ORDER BY next_attempt_at,created_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 token:=gen_random_uuid();
 UPDATE public.storage_delete_queue SET status='processing',claim_token=token,lease_until=now()+interval '2 minutes',
  attempt_started_at=NULL WHERE id=q.id;
 RETURN jsonb_build_object('id',q.id,'claim_token',token);
END $function$
;
ALTER TABLE public.storage_delete_queue ADD COLUMN deferred_count integer NOT NULL DEFAULT 0 CHECK(deferred_count>=0), ADD COLUMN deferred_events jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(deferred_events)='array' AND jsonb_array_length(deferred_events)<=2);
COMMENT ON COLUMN public.storage_delete_queue.deferred_count IS 'Provider throttling responses; never counted as proven file deletion failures or uncertain transport outcomes.';
COMMENT ON COLUMN public.storage_delete_queue.deferred_events IS 'First two bounded provider-pause observations supporting one central episode; excludes provider bodies and personal data.';
DROP FUNCTION public.finish_storage_delete(uuid,uuid,text,text,integer);
CREATE OR REPLACE FUNCTION public.finish_storage_delete(p_id uuid, p_claim uuid, p_secret text, p_outcome text, p_http_status integer DEFAULT NULL::integer, p_retry_after_seconds integer DEFAULT NULL)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE q public.storage_delete_queue; s text; why text; failures integer; events jsonb;
BEGIN
 PERFORM private.assert_storage_worker(p_secret);
 IF p_outcome NOT IN ('accepted','http_error','uncertain','deferred') OR p_outcome IS NULL
  OR (p_outcome='http_error' AND (p_http_status IS NULL OR p_http_status<400 OR p_http_status>599)) THEN
  RAISE EXCEPTION 'invalid_storage_result'; END IF;
 IF p_outcome='deferred' AND (p_http_status IS DISTINCT FROM 429 OR p_retry_after_seconds IS NULL OR p_retry_after_seconds<1) THEN RAISE EXCEPTION 'invalid_storage_defer'; END IF;
 SELECT * INTO q FROM public.storage_delete_queue WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR q.status<>'processing' OR q.claim_token IS DISTINCT FROM p_claim
  OR q.lease_until<=now() OR q.attempt_started_at IS NULL THEN RETURN false; END IF;
 failures:=q.failure_count;events:=q.failure_events;
 IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE id=q.object_id AND bucket_id=q.bucket AND name=q.path AND version=q.object_version) THEN
  s:=CASE WHEN EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id=q.bucket AND name=q.path) THEN 'skipped' ELSE 'succeeded' END;
  why:='target_no_longer_present';
 ELSIF p_outcome='deferred' THEN
  s:='pending';why:='storage_rate_limited';
  PERFORM private.defer_external_service('storage_delete',p_retry_after_seconds);
 ELSIF p_outcome='http_error' THEN
  failures:=failures+1;
  events:=events||jsonb_build_array(jsonb_build_object('attempt',q.attempt_count,'at',now(),'http_status',p_http_status));
  s:=CASE WHEN failures=2 THEN 'failed' ELSE 'pending' END;why:='storage_http_error';
 ELSE s:='uncertain';why:=CASE WHEN p_outcome='accepted' THEN 'deletion_not_confirmed' ELSE 'transport_unconfirmed' END;
 END IF;
 UPDATE public.storage_delete_queue SET status=s,failure_count=failures,failure_events=events,
  deferred_count=least(2147483647::bigint,deferred_count::bigint+CASE WHEN p_outcome='deferred' THEN 1 ELSE 0 END)::integer,
  deferred_events=CASE WHEN p_outcome='deferred' AND jsonb_array_length(deferred_events)<2 THEN deferred_events||jsonb_build_array(jsonb_build_object('at',now(),'http_status',p_http_status,'retry_after_seconds',p_retry_after_seconds)) ELSE deferred_events END,
  uncertain_count=uncertain_count+CASE WHEN s='uncertain' THEN 1 ELSE 0 END,
  next_attempt_at=clock_timestamp()+make_interval(secs=>CASE WHEN p_outcome='deferred' THEN p_retry_after_seconds ELSE 900 END),last_reason=why,
  finished_at=CASE WHEN s IN ('failed','succeeded','skipped') THEN now() END,
  claim_token=NULL,lease_until=NULL,attempt_started_at=NULL WHERE id=q.id;
 RETURN true;
END $function$
;
REVOKE ALL ON FUNCTION public.finish_storage_delete(uuid,uuid,text,text,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_storage_delete(uuid,uuid,text,text,integer,integer) TO service_role;
COMMENT ON FUNCTION public.finish_storage_delete(uuid,uuid,text,text,integer,integer) IS 'Fences version-specific deletion outcomes; provider throttling postpones work without counting as a proven file deletion failure.';
