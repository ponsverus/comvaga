ALTER TABLE private.monitor_occurrences ADD COLUMN dispatch_token uuid,ADD COLUMN dispatch_until timestamptz;
ALTER TABLE private.monitor_occurrences ADD CONSTRAINT monitor_dispatch_pair CHECK((dispatch_token IS NULL)=(dispatch_until IS NULL));
CREATE INDEX monitor_dispatch_active_idx ON private.monitor_occurrences(dispatch_until) WHERE dispatch_token IS NOT NULL;
COMMENT ON COLUMN private.monitor_occurrences.dispatch_token IS 'Transport ownership for one bounded sender invocation. Independent of each email claim and its stable provider idempotency key.';
COMMENT ON COLUMN private.monitor_occurrences.dispatch_until IS 'Two-minute sender lease. A lost callback or crashed invocation becomes dispatchable again without duplicating an accepted incident email.';
COMMENT ON INDEX private.monitor_dispatch_active_idx IS 'Finds the single active or expired sender reservation without scanning incident history.';
CREATE FUNCTION private.request_monitor_delivery() RETURNS bigint
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m private.monitor_occurrences; token uuid:=gen_random_uuid(); target text; secret text; request bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='monitor-protections' AND active) THEN RETURN NULL; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('monitor-mail-dispatch',0)) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM private.external_service_cooldowns WHERE scope='monitor_email' AND blocked_until>clock_timestamp()) THEN RETURN NULL; END IF;
 UPDATE private.monitor_occurrences SET dispatch_token=NULL,dispatch_until=NULL WHERE dispatch_token IS NOT NULL AND dispatch_until<=clock_timestamp();
 IF EXISTS(SELECT 1 FROM private.monitor_occurrences WHERE dispatch_token IS NOT NULL AND dispatch_until>clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT * INTO m FROM private.monitor_occurrences WHERE status='open'
  AND coalesce(email_next_attempt_at,'-infinity'::timestamptz)<=clock_timestamp()
  AND ((email_status='pending' AND (email_last_attempt_at IS NULL OR email_last_attempt_at<clock_timestamp()-interval '20 minutes'))
   OR (email_status='sending' AND email_last_attempt_at<clock_timestamp()-interval '10 minutes'))
 ORDER BY opened_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT decrypted_secret INTO target FROM vault.decrypted_secrets WHERE name='SUPABASE_PROJECT_URL';
 SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name='BILLING_WORKER_SECRET';
 IF nullif(target,'') IS NULL OR nullif(secret,'') IS NULL THEN RAISE EXCEPTION 'monitor_dispatch_configuration_missing'; END IF;
 UPDATE private.monitor_occurrences SET dispatch_token=token,dispatch_until=clock_timestamp()+interval '2 minutes' WHERE id=m.id;
 request:=net.http_post(url:=rtrim(target,'/')||'/functions/v1/monitor-protections',
 headers:=jsonb_build_object('Content-Type','application/json','x-billing-worker-secret',secret),
 body:=jsonb_build_object('dispatch_token',token),timeout_milliseconds:=120000);
 IF request IS NULL THEN RAISE EXCEPTION 'monitor_dispatch_request_missing'; END IF;
 RETURN request;
END $$;
REVOKE ALL ON FUNCTION private.request_monitor_delivery() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.request_monitor_delivery() IS 'Claims one bounded central sender invocation only while eligible incident emails exist. Serializes dispatch, honors provider waits and disabled schedules, and leaves per-incident keys and retry policy unchanged.';
CREATE FUNCTION public.continue_monitor_delivery(p_dispatch_token uuid DEFAULT NULL) RETURNS bigint
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='8s' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 UPDATE private.monitor_occurrences SET dispatch_token=NULL,dispatch_until=NULL
 WHERE dispatch_token IS NOT NULL AND dispatch_token=p_dispatch_token;
 RETURN private.request_monitor_delivery();
END $$;
REVOKE ALL ON FUNCTION public.continue_monitor_delivery(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.continue_monitor_delivery(uuid) TO service_role;
COMMENT ON FUNCTION public.continue_monitor_delivery(uuid) IS 'Releases only the matching sender reservation and requests another bounded invocation. A late worker cannot release its replacement; accepted incident emails remain ineligible.';
CREATE OR REPLACE FUNCTION private.scan_monitor_occurrences()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_changed integer:=0;
  signal record;
  v_routine_changed integer;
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

  perform private.request_monitor_delivery();
  return v_changed+v_routine_changed;
end;
$function$
;
