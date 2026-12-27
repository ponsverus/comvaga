-- Expand first; existing historical rows remain on their legacy delivery path.
ALTER TABLE public.notifications_logs
 ADD COLUMN recovery_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN dispatch_attempts integer NOT NULL DEFAULT 0 CHECK(dispatch_attempts BETWEEN 0 AND 5),
 ADD COLUMN dispatch_next_attempt_at timestamptz DEFAULT now(),
 ADD COLUMN dispatch_claim_token uuid,
 ADD COLUMN dispatch_lease_until timestamptz,
 ADD COLUMN dispatch_started_at timestamptz,
 ADD COLUMN retry_stopped_at timestamptz;
ALTER TABLE public.notifications_logs ADD CONSTRAINT notification_dispatch_ownership CHECK
 ((dispatch_claim_token IS NULL AND dispatch_lease_until IS NULL AND dispatch_started_at IS NULL)
 OR (dispatch_claim_token IS NOT NULL AND dispatch_lease_until IS NOT NULL));
CREATE INDEX notifications_recovery_due_idx ON public.notifications_logs(dispatch_next_attempt_at,id)
 WHERE recovery_enabled AND retry_stopped_at IS NULL AND status IN ('pending','error');
CREATE INDEX notifications_recovery_lease_idx ON public.notifications_logs(dispatch_lease_until,id)
 WHERE recovery_enabled AND dispatch_claim_token IS NOT NULL AND status IN ('pending','error');

CREATE FUNCTION private.notification_recovery_stop_reason(n public.notifications_logs)
RETURNS text LANGUAGE plpgsql SET search_path TO '' AS $function$
BEGIN
 IF n.created_at+interval '24 hours'<=clock_timestamp() THEN RETURN 'notification_retry_window_expired'; END IF;
 IF n.event IN ('new_booking','scheduled','reminder_30min') AND NOT EXISTS (
  SELECT 1 FROM public.appointments a WHERE a.id=n.appointment_id AND a.status='scheduled'
   AND a.date=n.scheduled_date AND a.start_time=n.scheduled_start_time
   AND a.date+a.start_time>(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')
 ) THEN RETURN 'notification_schedule_changed_or_started'; END IF;
 RETURN NULL;
END;
$function$;

CREATE FUNCTION private.assert_notification_dispatch(p_log_id uuid,p_dispatch_token uuid)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE n public.notifications_logs%ROWTYPE;
BEGIN
 SELECT * INTO n FROM public.notifications_logs WHERE id=p_log_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'notification_log_not_found'; END IF;
 IF n.recovery_enabled AND (p_dispatch_token IS NULL OR n.dispatch_claim_token IS DISTINCT FROM p_dispatch_token
  OR n.dispatch_lease_until<=clock_timestamp() OR n.dispatch_started_at IS NULL OR n.retry_stopped_at IS NOT NULL)
 THEN RAISE EXCEPTION 'notification_dispatch_superseded'; END IF;
END;
$function$;

CREATE FUNCTION private.close_notification_dispatch(p_log_id uuid,p_error text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE n public.notifications_logs%ROWTYPE; result jsonb; stop_reason text; next_recipient timestamptz; delay_seconds integer; expires_at timestamptz;
BEGIN
 SELECT * INTO n FROM public.notifications_logs WHERE id=p_log_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'notification_log_not_found'; END IF;
 result:=private.reconcile_notification_dispatch(n.id);
 SELECT * INTO n FROM public.notifications_logs WHERE id=p_log_id;
 IF n.status IN ('sent','skipped') THEN
  UPDATE public.notifications_logs SET dispatch_claim_token=NULL,dispatch_lease_until=NULL,
   dispatch_started_at=NULL,dispatch_next_attempt_at=NULL WHERE id=n.id;
  RETURN result;
 END IF;
 stop_reason:=private.notification_recovery_stop_reason(n);
 IF stop_reason='notification_schedule_changed_or_started' THEN
  UPDATE public.notifications_logs SET status='skipped',error_msg=stop_reason,retry_stopped_at=clock_timestamp(),
   dispatch_claim_token=NULL,dispatch_lease_until=NULL,dispatch_started_at=NULL,dispatch_next_attempt_at=NULL WHERE id=n.id;
  RETURN jsonb_build_object('state','skipped','provider_accepted',false,'deliveries',coalesce(result->'deliveries','0'::jsonb));
 END IF;
 IF n.dispatch_attempts>=5 OR stop_reason IS NOT NULL THEN
  UPDATE public.notifications_logs SET status='error',error_msg=coalesce(stop_reason,nullif(left(p_error,500),''),n.error_msg,'notification_attempts_exhausted'),
   retry_stopped_at=clock_timestamp(),dispatch_claim_token=NULL,dispatch_lease_until=NULL,
   dispatch_started_at=NULL,dispatch_next_attempt_at=NULL WHERE id=n.id;
  RETURN jsonb_build_object('state','error','provider_accepted',false,'deliveries',coalesce(result->'deliveries','0'::jsonb));
 END IF;
 delay_seconds:=least(900,60*power(2,greatest(n.dispatch_attempts-1,0))::integer);
 SELECT min(coalesce(next_attempt_at,clock_timestamp())) INTO next_recipient
  FROM private.notification_deliveries WHERE notification_log_id=n.id AND status<>'accepted';
 expires_at:=n.created_at+interval '24 hours';
 IF n.event IN ('new_booking','scheduled','reminder_30min') THEN
  expires_at:=least(expires_at,(n.scheduled_date+n.scheduled_start_time) AT TIME ZONE 'America/Sao_Paulo');
 END IF;
 UPDATE public.notifications_logs SET status='pending',
  error_msg=coalesce(nullif(left(p_error,500),''),n.error_msg,'notification_delivery_unconfirmed'),
  dispatch_claim_token=NULL,dispatch_lease_until=NULL,dispatch_started_at=NULL,
  dispatch_next_attempt_at=least(expires_at,greatest(clock_timestamp()+make_interval(secs=>delay_seconds),coalesce(next_recipient,clock_timestamp())))
 WHERE id=n.id;
 RETURN jsonb_build_object('state','pending','provider_accepted',false,'deliveries',coalesce(result->'deliveries','0'::jsonb));
END;
$function$;

CREATE FUNCTION private.refresh_notification_recovery(p_log_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE n public.notifications_logs%ROWTYPE;
BEGIN
 FOR n IN SELECT * FROM public.notifications_logs WHERE recovery_enabled
  AND status IN ('pending','error') AND retry_stopped_at IS NULL
  AND (p_log_id IS NULL OR id=p_log_id)
  AND ((dispatch_claim_token IS NOT NULL AND dispatch_lease_until<=clock_timestamp())
    OR (dispatch_claim_token IS NULL AND dispatch_next_attempt_at<=clock_timestamp()))
  ORDER BY dispatch_next_attempt_at NULLS FIRST,id FOR UPDATE SKIP LOCKED LIMIT 100
 LOOP
  IF n.dispatch_claim_token IS NOT NULL THEN
   UPDATE private.notification_deliveries SET status='error',claim_token=NULL,
    last_error='notification_delivery_unconfirmed',next_attempt_at=clock_timestamp()
   WHERE notification_log_id=n.id AND status IN ('pending','sending');
   PERFORM private.close_notification_dispatch(n.id,'notification_dispatch_unconfirmed');
  ELSIF n.dispatch_attempts>=5 OR private.notification_recovery_stop_reason(n) IS NOT NULL THEN
   PERFORM private.close_notification_dispatch(n.id,NULL);
  END IF;
 END LOOP;
END;
$function$;

CREATE FUNCTION private.dispatch_notification_recovery(p_limit integer DEFAULT 10,p_log_id uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SET search_path TO '' SET statement_timeout TO '10s' AS $function$
DECLARE n public.notifications_logs%ROWTYPE; target text; secret text; token uuid; request bigint; dispatched integer:=0;
BEGIN
 IF p_limit NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'invalid_notification_dispatch_limit'; END IF;
 PERFORM private.refresh_notification_recovery(p_log_id);
 SELECT decrypted_secret INTO target FROM vault.decrypted_secrets WHERE name='NOTIFY_FUNCTION_URL';
 SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name='WEBHOOK_SECRET';
 IF nullif(target,'') IS NULL OR nullif(secret,'') IS NULL THEN RETURN 0; END IF;
 FOR n IN SELECT * FROM public.notifications_logs WHERE recovery_enabled
  AND status IN ('pending','error') AND retry_stopped_at IS NULL AND dispatch_attempts<5
  AND dispatch_claim_token IS NULL AND dispatch_next_attempt_at<=clock_timestamp()
  AND (p_log_id IS NULL OR id=p_log_id)
  ORDER BY dispatch_next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT p_limit
 LOOP
  token:=gen_random_uuid();
  UPDATE public.notifications_logs SET status='pending',dispatch_attempts=dispatch_attempts+1,
   dispatch_claim_token=token,dispatch_lease_until=clock_timestamp()+interval '2 minutes',
   dispatch_started_at=NULL,dispatch_next_attempt_at=NULL,request_id=NULL WHERE id=n.id;
  BEGIN
   request:=net.http_post(url:=target,
    headers:=jsonb_build_object('Content-Type','application/json','x-webhook-secret',secret),
    body:=jsonb_build_object('record',jsonb_build_object('id',n.appointment_id),
      'log_id',n.id,'event',n.event,'dispatch_token',token),timeout_milliseconds:=45000);
   UPDATE public.notifications_logs SET request_id=request WHERE id=n.id;
  EXCEPTION WHEN OTHERS THEN
   PERFORM private.close_notification_dispatch(n.id,'notification_enqueue_failed');
  END;
  dispatched:=dispatched+1;
 END LOOP;
 RETURN dispatched;
END;
$function$;

CREATE FUNCTION public.begin_notification_dispatch(p_log_id uuid,p_appointment_id uuid,p_event text,p_dispatch_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE n public.notifications_logs%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 SELECT * INTO n FROM public.notifications_logs WHERE id=p_log_id AND appointment_id=p_appointment_id FOR UPDATE;
 IF NOT FOUND OR NOT n.recovery_enabled OR p_dispatch_token IS NULL
  OR n.dispatch_claim_token IS DISTINCT FROM p_dispatch_token OR n.dispatch_lease_until<=clock_timestamp()
  OR n.dispatch_started_at IS NOT NULL OR n.retry_stopped_at IS NOT NULL OR n.status IN ('sent','skipped')
  OR (CASE WHEN n.event='new_booking' THEN 'scheduled' ELSE n.event END) IS DISTINCT FROM p_event
 THEN RETURN false; END IF;
 IF private.notification_recovery_stop_reason(n) IS NOT NULL THEN
  PERFORM private.close_notification_dispatch(n.id,NULL); RETURN false;
 END IF;
 UPDATE public.notifications_logs SET dispatch_started_at=clock_timestamp() WHERE id=n.id;
 RETURN true;
END;
$function$;

CREATE FUNCTION public.complete_notification_dispatch(p_log_id uuid,p_dispatch_token uuid,p_error text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 PERFORM private.assert_notification_dispatch(p_log_id,p_dispatch_token);
 IF NOT EXISTS(SELECT 1 FROM public.notifications_logs WHERE id=p_log_id AND recovery_enabled) THEN
  RAISE EXCEPTION 'notification_recovery_not_enabled';
 END IF;
 RETURN private.close_notification_dispatch(p_log_id,p_error);
END;
$function$;

REVOKE ALL ON FUNCTION private.notification_recovery_stop_reason(public.notifications_logs) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION private.assert_notification_dispatch(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION private.close_notification_dispatch(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION private.refresh_notification_recovery(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION private.dispatch_notification_recovery(integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.begin_notification_dispatch(uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.complete_notification_dispatch(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.begin_notification_dispatch(uuid,uuid,text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_notification_dispatch(uuid,uuid,text) TO service_role;
COMMENT ON COLUMN public.notifications_logs.recovery_enabled IS 'Opts newly enqueued events into durable recovery. Historical errors are not replayed automatically.';
COMMENT ON COLUMN public.notifications_logs.dispatch_attempts IS 'Actual HTTP dispatch attempts, including failed transport before Edge startup; maximum five.';
COMMENT ON COLUMN public.notifications_logs.dispatch_next_attempt_at IS 'Earliest next dispatch; respects progressive backoff and per-recipient provider Retry-After.';
COMMENT ON COLUMN public.notifications_logs.dispatch_claim_token IS 'Fresh ownership identity for one HTTP dispatch; late requests cannot mutate its replacement.';
COMMENT ON COLUMN public.notifications_logs.dispatch_lease_until IS 'Two-minute transport and processing lease; the Edge deadline is thirty-five seconds.';
COMMENT ON COLUMN public.notifications_logs.dispatch_started_at IS 'First valid Edge invocation for this dispatch token; duplicates do not execute the same claim concurrently.';
COMMENT ON COLUMN public.notifications_logs.retry_stopped_at IS 'Terminal automatic recovery boundary; failed work is then eligible for the existing monitoring central.';
COMMENT ON CONSTRAINT notifications_logs_dispatch_attempts_check ON public.notifications_logs IS 'Bounds automatic appointment email transport attempts to five.';
COMMENT ON CONSTRAINT notification_dispatch_ownership ON public.notifications_logs IS 'Keeps dispatch ownership, lease and start fields consistent.';
COMMENT ON INDEX public.notifications_recovery_due_idx IS 'Finds pending recovery work without scanning completed notification history.';
COMMENT ON INDEX public.notifications_recovery_lease_idx IS 'Finds interrupted dispatches by their processing lease.';
COMMENT ON FUNCTION private.notification_recovery_stop_reason(public.notifications_logs) IS 'Stops new recovery after twenty-four hours, or stops booking/reminder notices after the captured schedule changes, is canceled or starts. Cancellation notices retain a twenty-four-hour window.';
COMMENT ON FUNCTION private.assert_notification_dispatch(uuid,uuid) IS 'Locks the parent before its deliveries and fences managed work by its live dispatch token. Legacy service calls remain compatible only for nonmanaged rows.';
COMMENT ON FUNCTION private.close_notification_dispatch(uuid,text) IS 'Reconciles accepted recipients, stops obsolete/exhausted work, or schedules bounded progressive retries while preserving frozen recipient messages and provider keys.';
COMMENT ON FUNCTION private.refresh_notification_recovery(uuid) IS 'Recovers expired dispatch leases under parent-first locks and closes expired work in bounded batches, without making external requests.';
COMMENT ON FUNCTION private.dispatch_notification_recovery(integer,uuid) IS 'Dispatches up to twenty due persisted events with SKIP LOCKED and fresh tokens; default ten. Uses this project notification URL and existing webhook credential, never scanning completed history or replaying historical errors.';
COMMENT ON FUNCTION public.begin_notification_dispatch(uuid,uuid,text,uuid) IS 'Service-only claim validation before Edge processing. Rejects duplicate starts, stale tokens, mismatched identities and obsolete work.';
COMMENT ON FUNCTION public.complete_notification_dispatch(uuid,uuid,text) IS 'Service-only completion of the live dispatch. A stale execution cannot finalize or reschedule its replacement.';

DROP FUNCTION public.prepare_notification_deliveries(uuid,uuid,text,jsonb);

CREATE OR REPLACE FUNCTION public.prepare_notification_deliveries(p_log_id uuid, p_appointment_id uuid, p_event text, p_deliveries jsonb DEFAULT NULL::jsonb, p_dispatch_token uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  n public.notifications_logs%ROWTYPE;
  d jsonb;
  items jsonb;
  normalized_event text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  SELECT * INTO n FROM public.notifications_logs WHERE id=p_log_id AND appointment_id=p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'notification_log_not_found'; END IF;
  PERFORM private.assert_notification_dispatch(n.id,p_dispatch_token);
  normalized_event:=CASE WHEN n.event='new_booking' THEN 'scheduled' ELSE n.event END;
  IF normalized_event IS DISTINCT FROM p_event OR p_event NOT IN ('scheduled','canceled_by_client','canceled_by_professional','reminder_30min') THEN
    RAISE EXCEPTION 'notification_event_mismatch';
  END IF;
  IF n.status IN ('sent','skipped') THEN
    RETURN jsonb_build_object('state',n.status,'provider_accepted',n.status='sent','deliveries','[]'::jsonb);
  END IF;
  IF n.scheduled_date IS NULL THEN
    UPDATE public.notifications_logs nl SET scheduled_date=a.date,scheduled_start_time=a.start_time
      FROM public.appointments a WHERE nl.id=p_log_id AND a.id=n.appointment_id
      RETURNING nl.* INTO n;
  END IF;
  IF n.created_at < clock_timestamp()-interval '29 days' OR
    (n.event='reminder_30min' AND NOT EXISTS (
      SELECT 1 FROM public.appointments a WHERE a.id=n.appointment_id AND a.status='scheduled'
        AND a.date=n.scheduled_date AND a.start_time=n.scheduled_start_time
        AND a.date+a.start_time > (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')
    )) THEN
    UPDATE public.notifications_logs SET status='skipped',error_msg='notification_outdated' WHERE id=p_log_id;
    RETURN jsonb_build_object('state','skipped','provider_accepted',false,'deliveries','[]'::jsonb);
  END IF;
  SELECT jsonb_agg(jsonb_build_object('id',id,'status',status) ORDER BY recipient_key) INTO items
    FROM private.notification_deliveries WHERE notification_log_id=p_log_id;
  IF items IS NOT NULL THEN
    RETURN jsonb_build_object('state','ready','deliveries',items,'scheduled_date',n.scheduled_date,'scheduled_start_time',n.scheduled_start_time);
  END IF;
  IF p_deliveries IS NULL THEN
    RETURN jsonb_build_object('state','unprepared','deliveries','[]'::jsonb,'scheduled_date',n.scheduled_date,'scheduled_start_time',n.scheduled_start_time);
  END IF;
  IF jsonb_typeof(p_deliveries) IS DISTINCT FROM 'array' OR jsonb_array_length(p_deliveries) NOT BETWEEN 1 AND 2 THEN
    RAISE EXCEPTION 'notification_recipients_invalid';
  END IF;
  FOR d IN SELECT value FROM jsonb_array_elements(p_deliveries) LOOP
    IF nullif(btrim(d->>'recipient_key'),'') IS NULL
      OR jsonb_typeof(d->'message') IS DISTINCT FROM 'object'
      OR nullif(btrim(d#>>'{message,to}'),'') IS NULL
      OR jsonb_typeof(d#>'{message,subject}') IS DISTINCT FROM 'string'
      OR jsonb_typeof(d#>'{message,html}') IS DISTINCT FROM 'string'
      OR jsonb_typeof(d#>'{message,includeUnsubscribed}') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(d#>'{message,disableClickTracking}') IS DISTINCT FROM 'boolean'
    THEN RAISE EXCEPTION 'notification_message_invalid'; END IF;
    INSERT INTO private.notification_deliveries(notification_log_id,recipient_key,message)
      VALUES(p_log_id,d->>'recipient_key',d->'message');
  END LOOP;
  SELECT jsonb_agg(jsonb_build_object('id',id,'status',status) ORDER BY recipient_key) INTO items
    FROM private.notification_deliveries WHERE notification_log_id=p_log_id;
  RETURN jsonb_build_object('state','ready','deliveries',items,'scheduled_date',n.scheduled_date,'scheduled_start_time',n.scheduled_start_time);
END;
$function$
;

REVOKE ALL ON FUNCTION public.prepare_notification_deliveries(uuid,uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_notification_deliveries(uuid,uuid,text,jsonb,uuid) TO service_role;

COMMENT ON FUNCTION public.prepare_notification_deliveries(uuid,uuid,text,jsonb,uuid) IS 'Service-only preparation of one logical appointment notification. Atomically freezes its complete recipient list and messages; repeated preparation reuses existing identities and payloads. Recovery-managed dispatches additionally require the current live dispatch token; legacy calls remain compatible.';

DROP FUNCTION public.claim_notification_delivery(uuid);

CREATE OR REPLACE FUNCTION public.claim_notification_delivery(p_delivery_id uuid, p_dispatch_token uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  d private.notification_deliveries%ROWTYPE;
  n public.notifications_logs%ROWTYPE;
  token uuid:=gen_random_uuid();
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  PERFORM private.assert_notification_dispatch((SELECT notification_log_id FROM private.notification_deliveries WHERE id=p_delivery_id),p_dispatch_token);
  SELECT * INTO d FROM private.notification_deliveries WHERE id=p_delivery_id FOR UPDATE;
  IF NOT FOUND OR d.status='accepted' THEN RETURN NULL; END IF;
  SELECT * INTO n FROM public.notifications_logs WHERE id=d.notification_log_id;
  IF n.status='skipped' THEN RETURN NULL; END IF;
  IF n.created_at < clock_timestamp()-interval '29 days' THEN
    UPDATE private.notification_deliveries SET status='error',claim_token=NULL,last_error='notification_retry_window_expired' WHERE id=d.id;
    RETURN NULL;
  END IF;
  IF n.event='reminder_30min' AND NOT EXISTS (
    SELECT 1 FROM public.appointments a WHERE a.id=n.appointment_id AND a.status='scheduled'
      AND a.date=n.scheduled_date AND a.start_time=n.scheduled_start_time
      AND a.date+a.start_time > (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')
  ) THEN RETURN NULL; END IF;
  IF (d.status='sending' AND d.last_attempt_at >= clock_timestamp()-interval '2 minutes')
    OR (d.status='error' AND d.next_attempt_at > clock_timestamp()) THEN RETURN NULL; END IF;
  UPDATE private.notification_deliveries SET status='sending',claim_token=token,
    attempts=attempts+1,last_attempt_at=clock_timestamp(),next_attempt_at=NULL,last_error=NULL WHERE id=d.id;
  RETURN jsonb_build_object('id',d.id,'claim_token',token,'idempotency_key',d.idempotency_key,'message',d.message);
END;
$function$
;

REVOKE ALL ON FUNCTION public.claim_notification_delivery(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_notification_delivery(uuid,uuid) TO service_role;

COMMENT ON FUNCTION public.claim_notification_delivery(uuid,uuid) IS 'Service-only acquisition of one unsent recipient delivery with a fresh ownership token. Preserves the provider key, honors retry timing and refuses expired logical events. Recovery-managed dispatches additionally require the current live dispatch token; legacy calls remain compatible.';

DROP FUNCTION public.finish_notification_delivery(uuid,uuid,text,text,integer);

CREATE OR REPLACE FUNCTION public.finish_notification_delivery(p_delivery_id uuid, p_claim_token uuid, p_provider_id text, p_error text, p_retry_after_seconds integer DEFAULT NULL::integer, p_dispatch_token uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  log_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  PERFORM private.assert_notification_dispatch((SELECT notification_log_id FROM private.notification_deliveries WHERE id=p_delivery_id),p_dispatch_token);
  IF p_claim_token IS NULL OR ((p_provider_id IS NULL)=(p_error IS NULL))
    OR (p_provider_id IS NOT NULL AND nullif(btrim(p_provider_id),'') IS NULL)
    OR (p_retry_after_seconds IS NOT NULL AND p_retry_after_seconds NOT BETWEEN 0 AND 2505600)
  THEN RAISE EXCEPTION 'notification_delivery_result_invalid'; END IF;
  UPDATE private.notification_deliveries SET
    status=CASE WHEN p_provider_id IS NOT NULL THEN 'accepted' ELSE 'error' END,
    accepted_at=CASE WHEN p_provider_id IS NOT NULL THEN clock_timestamp() ELSE NULL END,
    provider_message_id=p_provider_id,last_error=CASE WHEN p_error IS NULL THEN NULL ELSE left(p_error,500) END,
    next_attempt_at=CASE WHEN p_error IS NULL THEN NULL ELSE clock_timestamp()+make_interval(secs=>greatest(60,coalesce(p_retry_after_seconds,60))) END,
    claim_token=NULL
    WHERE id=p_delivery_id AND status='sending' AND claim_token=p_claim_token
    RETURNING notification_log_id INTO log_id;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM private.reconcile_notification_dispatch(log_id);
  RETURN true;
END;
$function$
;

REVOKE ALL ON FUNCTION public.finish_notification_delivery(uuid,uuid,text,text,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.finish_notification_delivery(uuid,uuid,text,text,integer,uuid) TO service_role;

COMMENT ON FUNCTION public.finish_notification_delivery(uuid,uuid,text,text,integer,uuid) IS 'Service-only recording of provider acceptance or failure for the matching current claim. Reconciles the parent atomically and ignores obsolete claims. Recovery-managed dispatches additionally require the current live dispatch token; legacy calls remain compatible.';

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
  elsif tg_table_name = 'auth_email_logs'
        and v_row->>'status' in ('provider_error', 'internal_error')
        and nullif(v_row->'metadata'->>'signup_job_id','') is null then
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
  ) s
  order by s.case_key, s.priority desc;
$function$
;

CREATE OR REPLACE FUNCTION public.fn_reconcile_notification_logs()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '10s'
AS $function$
declare
  pending_log record;
begin
  update private.notification_deliveries
    set status='error',claim_token=null,last_error='notification_delivery_unconfirmed',
        next_attempt_at=clock_timestamp()
    where exists (select 1 from public.notifications_logs legacy where legacy.id=notification_log_id and not legacy.recovery_enabled)
      and status in ('pending','sending')
      and coalesce(last_attempt_at,created_at) < clock_timestamp()-interval '2 minutes';
  for pending_log in
    select nl.id from public.notifications_logs nl
    where not nl.recovery_enabled and (nl.status='pending' or (nl.status='sent' and nl.event='reminder_30min' and exists (
      select 1 from public.appointments a where a.id=nl.appointment_id and a.reminder_sent=false
    ))) and exists (select 1 from private.notification_deliveries d where d.notification_log_id=nl.id)
  loop
    perform private.reconcile_notification_dispatch(pending_log.id);
  end loop;

  with responses as materialized (
    select nl.id, nl.appointment_id, nl.event, r.created,
      case
        when r.timed_out is false
          and r.error_msg is null
          and r.status_code between 200 and 299
          and pg_input_is_valid(coalesce(r.content, ''), 'jsonb')
        then coalesce(r.content::jsonb -> 'provider_accepted' = 'true'::jsonb, false)
        else false
      end as accepted,
      left(coalesce(nullif(r.error_msg, ''),
        case
          when r.timed_out is true then 'pg_net timeout'
          when r.status_code between 200 and 299 then 'provider_acceptance_not_confirmed'
          when r.status_code is not null then 'http_status:' || r.status_code::text
          else 'failed to invoke edge function'
        end), 1000) as failure
    from public.notifications_logs nl
    join net._http_response r on r.id = nl.request_id
    where not nl.recovery_enabled and not exists (select 1 from private.notification_deliveries d where d.notification_log_id=nl.id)
      and (nl.status = 'pending'
       or (
         nl.status = 'sent'
         and nl.event = 'reminder_30min'
         and exists (
           select 1 from public.appointments a
           where a.id = nl.appointment_id and a.reminder_sent = false
         )
       ))
  ), reconciled as (
    update public.notifications_logs nl
    set status = case when r.accepted then 'sent' else 'error' end,
        sent_at = case when r.accepted then coalesce(nl.sent_at, r.created) else nl.sent_at end,
        error_msg = case when r.accepted then null else r.failure end
    from responses r
    where nl.id = r.id
      and nl.status = 'pending'
  )
  update public.appointments a
  set reminder_sent = true
  from responses r
  where r.appointment_id = a.id
    and r.event = 'reminder_30min'
    and r.accepted
    and a.reminder_sent = false;

  update public.notifications_logs nl
  set status = 'error',
      error_msg = 'no pg_net response after 30 minutes'
  where not nl.recovery_enabled and nl.status = 'pending'
    and not exists (select 1 from private.notification_deliveries d where d.notification_log_id=nl.id)
    and nl.request_id is not null
    and nl.created_at < now() - interval '30 minutes'
    and not exists (
      select 1
      from net._http_response r
      where r.id = nl.request_id
    );

  update public.notifications_logs nl
  set status = 'error',
      error_msg = 'legacy pending item without request_id for automatic reconciliation'
  where not nl.recovery_enabled and nl.status = 'pending'
    and not exists (select 1 from private.notification_deliveries d where d.notification_log_id=nl.id)
    and nl.request_id is null
    and nl.created_at < now() - interval '6 hours';
  perform private.refresh_notification_recovery();
end;
$function$
;

COMMENT ON FUNCTION private.capture_monitor_source_error() IS 'Captures existing failures; queued signup email attempts use their own job case instead of one central case per provider retry. Includes bounded appointment-email recovery while preserving other monitoring and legacy behavior.';

COMMENT ON FUNCTION private.monitor_active_signals() IS 'Reads existing monitoring signals plus failed or overdue initial confirmation jobs, without treating unconfirmed accounts themselves as failed email sends. Includes bounded appointment-email recovery while preserving other monitoring and legacy behavior.';

COMMENT ON FUNCTION public.fn_reconcile_notification_logs() IS 'Recovers interrupted per-recipient attempts and aggregates their acceptance evidence on the existing cron. Retains pg_net response reconciliation only for legacy events without a recipient ledger. Includes bounded appointment-email recovery while preserving other monitoring and legacy behavior.';
