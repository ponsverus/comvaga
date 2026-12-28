-- Activate only after the new worker and monitoring formatter have been deployed.
CREATE OR REPLACE FUNCTION public.claim_storage_delete(p_secret text) RETURNS jsonb LANGUAGE plpgsql
 SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.storage_delete_queue; token uuid;
BEGIN
 PERFORM private.assert_storage_worker(p_secret);
 PERFORM private.refresh_storage_delete_queue();
 SELECT * INTO q FROM public.storage_delete_queue WHERE status IN ('pending','uncertain')
  AND next_attempt_at<=now() ORDER BY next_attempt_at,created_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 token:=gen_random_uuid();
 UPDATE public.storage_delete_queue SET status='processing',claim_token=token,lease_until=now()+interval '2 minutes',
  attempt_started_at=NULL WHERE id=q.id;
 RETURN jsonb_build_object('id',q.id,'claim_token',token);
END $$;
COMMENT ON FUNCTION public.claim_storage_delete(text) IS 'Claims one due item with SKIP LOCKED and a fresh two minute lease; reservation alone consumes no attempt.';
ALTER TABLE public.storage_delete_queue DROP CONSTRAINT storage_delete_queue_bucket_path_key;
CREATE UNIQUE INDEX storage_delete_active_path_key ON public.storage_delete_queue(bucket,path)
 WHERE status IN ('pending','processing','uncertain','failed');
CREATE OR REPLACE FUNCTION private.guard_storage_delete_queue_insert() RETURNS trigger LANGUAGE plpgsql
 SECURITY DEFINER SET search_path='' AS $$
DECLARE o storage.objects;
BEGIN
 -- Serialize enqueue generations for the same path, without locking unrelated files.
 PERFORM pg_advisory_xact_lock(hashtextextended('storage-delete:'||new.bucket||'/'||new.path,0));
 SELECT * INTO o FROM storage.objects WHERE bucket_id=new.bucket AND name=new.path;
 IF NOT FOUND THEN RETURN NULL; END IF;
 new.object_id:=o.id;new.object_version:=o.version;
 UPDATE public.storage_delete_queue SET status='skipped',finished_at=now(),last_reason='object_replaced',
  claim_token=NULL,lease_until=NULL,attempt_started_at=NULL
 WHERE bucket=new.bucket AND path=new.path AND status IN ('pending','processing','uncertain','failed')
  AND (object_id IS DISTINCT FROM o.id OR object_version IS DISTINCT FROM o.version);
 RETURN new;
END $$;
COMMENT ON FUNCTION private.guard_storage_delete_queue_insert() IS 'Snapshots object identity, skips absent objects and supersedes obsolete generations without deleting their history.';
CREATE OR REPLACE FUNCTION public.release_gallery_upload(p_business uuid, p_upload uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH released AS (
    DELETE FROM private.gallery_upload_slots
    WHERE id = p_upload AND business_id = p_business AND expires_at IS NOT NULL
    RETURNING business_id, id
  )
  INSERT INTO public.storage_delete_queue (bucket, path)
  SELECT 'galleries', business_id::text || '/' || id::text || '.webp' FROM released
  ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;
$function$
;
CREATE OR REPLACE FUNCTION public.queue_business_logo_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old_path text;
  v_new_path text;
begin
  if old.logo_path is not null then
    v_old_path := pg_catalog.regexp_replace(old.logo_path, '^logos/', '');
    v_new_path := pg_catalog.regexp_replace(coalesce(new.logo_path, ''), '^logos/', '');
    if v_old_path is distinct from v_new_path
       and old.id is not null
       and pg_catalog.starts_with(v_old_path, old.id::text || '/')
       and pg_catalog.strpos(v_old_path, '..') = 0 then
      insert into public.storage_delete_queue (bucket, path)
      values ('logos', v_old_path)
      ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;
    end if;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.queue_business_storage_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old_path text;
  v_target_path text;
begin
  v_old_path := nullif(pg_catalog.regexp_replace(coalesce(old.logo_path, ''), '^logos/', ''), '');
  if v_old_path is not null
     and old.id is not null
     and pg_catalog.starts_with(v_old_path, old.id::text || '/')
     and pg_catalog.strpos(v_old_path, '..') = 0 then
    v_target_path := v_old_path;
  else
    v_target_path := old.id::text || '/logo.webp';
  end if;

  insert into public.storage_delete_queue (bucket, path)
  values ('logos', v_target_path)
  ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;

  return old;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.queue_client_avatar_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old_path text;
  v_new_path text;
begin
  if old.avatar_path is not null then
    v_old_path := pg_catalog.regexp_replace(old.avatar_path, '^avatars/', '');
    v_new_path := pg_catalog.regexp_replace(coalesce(new.avatar_path, ''), '^avatars/', '');
    if v_old_path is distinct from v_new_path
       and old.user_id is not null
       and pg_catalog.starts_with(v_old_path, old.user_id::text || '/')
       and pg_catalog.strpos(v_old_path, '..') = 0 then
      insert into public.storage_delete_queue (bucket, path)
      values ('avatars', v_old_path)
      ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;
    end if;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.queue_client_storage_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old_path text;
begin
  if old.avatar_path is not null then
    v_old_path := pg_catalog.regexp_replace(old.avatar_path, '^avatars/', '');
    if old.user_id is not null
       and pg_catalog.starts_with(v_old_path, old.user_id::text || '/')
       and pg_catalog.strpos(v_old_path, '..') = 0 then
      insert into public.storage_delete_queue (bucket, path)
      values ('avatars', v_old_path)
      ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;
    end if;
  end if;
  return old;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.queue_gallery_storage_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old_path text;
  v_new_path text;
begin
  v_old_path := pg_catalog.regexp_replace(coalesce(old.path, ''), '^galleries/', '');

  if tg_op = 'UPDATE' then
    v_new_path := pg_catalog.regexp_replace(coalesce(new.path, ''), '^galleries/', '');
    if v_old_path is not distinct from v_new_path then
      return new;
    end if;
  end if;

  if old.business_id is not null
     and pg_catalog.starts_with(v_old_path, old.business_id::text || '/')
     and pg_catalog.strpos(v_old_path, '..') = 0 then
    insert into public.storage_delete_queue (bucket, path)
    values ('galleries', v_old_path)
    ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.enqueue_owned_orphan_storage_delete(p_bucket text, p_path text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_path text := pg_catalog.btrim(coalesce(p_path, ''));
  v_business_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if pg_catalog.length(v_path) > 128 then
    raise exception 'invalid_storage_delete_path';
  end if;

  if p_bucket = 'avatars' then
    if v_path !~ ('^' || v_uid::text || '/avatar-[0-9]+[.]webp$') then
      raise exception 'invalid_storage_delete_path';
    end if;
    if exists (
      select 1 from public.clients c
      where c.avatar_path in (v_path, 'avatars/' || v_path)
    ) then
      return;
    end if;
  elsif p_bucket = 'logos' then
    if v_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/logo[.]webp$' then
      raise exception 'invalid_storage_delete_path';
    end if;
    v_business_id := pg_catalog.split_part(v_path, '/', 1)::uuid;
    if not exists (
      select 1 from public.businesses n
      where n.id = v_business_id and n.owner_id = v_uid
    ) then
      raise exception 'access_denied';
    end if;
    if exists (
      select 1 from public.businesses n
      where n.logo_path in (v_path, 'logos/' || v_path)
    ) then
      return;
    end if;
  else
    raise exception 'invalid_storage_delete_bucket';
  end if;

  insert into public.storage_delete_queue (bucket, path)
  values (p_bucket, v_path)
  ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.cleanup_logs_and_rate_limits()
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
 SET statement_timeout TO '12s'
AS $function$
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
$function$;
COMMENT ON FUNCTION private.cleanup_logs_and_rate_limits() IS 'Daily transactional retention for logs, controls, reservations and successful or skipped Storage deletion history (thirty days). Failed Storage items remain available for manual investigation.';
CREATE OR REPLACE FUNCTION public.fn_cron_process_storage_delete()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '10s'
AS $function$
declare
  _token text;
  _project_url text;
begin
  select decrypted_secret into _token
  from vault.decrypted_secrets
  where name = 'STORAGE_CRON_SECRET'
  limit 1;

  select decrypted_secret into _project_url
  from vault.decrypted_secrets
  where name = 'SUPABASE_PROJECT_URL'
  limit 1;

  if coalesce(_token, '') = '' then
    raise exception 'storage_cron_secret_missing';
  end if;

  if coalesce(_project_url, '') = '' then
    raise exception 'supabase_project_url_missing';
  end if;

  perform net.http_post(
    url := rtrim(_project_url, '/') || '/functions/v1/process-storage-delete-queue',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || _token
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
end;
$function$
;
REVOKE ALL ON public.storage_delete_queue FROM anon,authenticated,service_role;
DO $$DECLARE j record;BEGIN
 FOR j IN SELECT jobid FROM cron.job WHERE jobname='process-storage-delete-queue' LOOP
  PERFORM cron.alter_job(j.jobid,command:=$cmd$select public.fn_cron_process_storage_delete() where exists
   (select 1 from public.storage_delete_queue where
    (status in ('pending','uncertain') and next_attempt_at<=now()) or (status='processing' and lease_until<=now()));$cmd$);
 END LOOP;
END $$;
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
    where (n.status = 'error' and (not n.recovery_enabled or n.retry_stopped_at is not null))
      or (n.recovery_enabled and n.retry_stopped_at is null and n.status in ('pending','error')
        and ((n.dispatch_claim_token is null and n.dispatch_next_attempt_at < now()-interval '15 minutes')
          or n.dispatch_lease_until < now()-interval '15 minutes'))

    union all
    select 'auth_email:' || a.id::text, 'auth_email_error', null::uuid,
      jsonb_build_object('log_id', a.id, 'action', a.action_type, 'error_code', a.error_code), 10
    from public.auth_email_logs a
    where a.status in ('provider_error', 'internal_error')
      and nullif(a.metadata->>'signup_job_id','') is null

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
$function$
;
CREATE OR REPLACE FUNCTION private.scan_monitor_occurrences()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_changed integer;
  v_url text;
  v_secret text;
begin
  perform private.refresh_storage_delete_queue();
  perform private.refresh_billing_worker_runs();
  perform private.refresh_asaas_quota_monitoring();
  insert into private.monitor_occurrences (case_key, rule_code, business_id, evidence)
  select case_key, rule_code, business_id, evidence
  from (
    select * from private.monitor_active_signals()
    union all
    select * from private.billing_worker_monitor_signals()
  ) as signals
  on conflict (case_key) do update
    set rule_code = excluded.rule_code,
        evidence = excluded.evidence,
        last_seen_at = now(),
        email_status = 'pending',
        email_idempotency_key = gen_random_uuid(),
        email_last_attempt_at = null,
        email_accepted_at = null,
        email_last_error = null,
        email_provider_id = null,
        email_claim_token = null
  where private.monitor_occurrences.status = 'open'
    and excluded.rule_code in ('cancel_db_sync_failed', 'reactivation_failed')
    and private.monitor_occurrences.rule_code <> excluded.rule_code
    and private.monitor_occurrences.rule_code not in ('cancel_db_sync_failed', 'reactivation_failed');
  get diagnostics v_changed = row_count;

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
  return v_changed;
end;
$function$
;
