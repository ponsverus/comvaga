CREATE OR REPLACE FUNCTION public.fn_cron_process_storage_delete() RETURNS void LANGUAGE plpgsql
 SECURITY DEFINER SET search_path='' SET statement_timeout='10s' AS $$
DECLARE token text; target text; run_id uuid:=gen_random_uuid(); request_id bigint;
BEGIN
 SELECT decrypted_secret INTO token FROM vault.decrypted_secrets WHERE name='STORAGE_CRON_SECRET' LIMIT 1;
 SELECT decrypted_secret INTO target FROM vault.decrypted_secrets WHERE name='SUPABASE_PROJECT_URL' LIMIT 1;
 IF coalesce(token,'')='' THEN RAISE EXCEPTION 'storage_cron_secret_missing'; END IF;
 IF coalesce(target,'')='' THEN RAISE EXCEPTION 'supabase_project_url_missing'; END IF;
 request_id:=net.http_post(url:=rtrim(target,'/')||'/functions/v1/process-storage-delete-queue',
  headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||token),
  body:=jsonb_build_object('storage_worker_run_id',run_id),timeout_milliseconds:=120000);
 IF request_id IS NULL THEN RAISE EXCEPTION 'storage_dispatch_request_id_missing'; END IF;
 INSERT INTO private.storage_worker_runs(id,source,net_request_id) VALUES(run_id,'dispatch',request_id);
END $$;
COMMENT ON FUNCTION public.fn_cron_process_storage_delete() IS 'Dispatches the existing Storage worker and atomically records its correlation and pg_net request IDs. Missing configuration raises SQL failure; no new scheduler is installed.';
CREATE OR REPLACE FUNCTION private.scan_monitor_occurrences()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_changed integer;
  v_routine_changed integer;
  v_url text;
  v_secret text;
begin
  v_routine_changed:=private.refresh_routine_monitoring();
  perform private.refresh_storage_delete_queue();
  v_routine_changed:=v_routine_changed+private.refresh_storage_worker_monitoring();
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
  return v_changed+v_routine_changed;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.cleanup_logs_and_rate_limits()
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
 SET statement_timeout TO '12s'
AS $function$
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
COMMENT ON FUNCTION private.cleanup_logs_and_rate_limits() IS 'Existing daily transactional retention, including thirty-day Storage worker run evidence. Central incident evidence survives source retention; no new cleanup scheduler is created.';
