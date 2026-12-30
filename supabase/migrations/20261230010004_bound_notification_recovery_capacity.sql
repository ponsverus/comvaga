ALTER TABLE private.external_service_cooldowns DROP CONSTRAINT external_service_cooldowns_scope_check;
ALTER TABLE private.external_service_cooldowns ADD CONSTRAINT external_service_cooldowns_scope_check CHECK(scope IN ('asaas_subscription_sync','monitor_email','storage_delete','asaas_background','notification_email'));
CREATE FUNCTION private.notification_send_deadline(n public.notifications_logs) RETURNS timestamptz
 LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT least(n.created_at+interval '24 hours',CASE
 WHEN n.event IN ('new_booking','scheduled') THEN (n.scheduled_date+n.scheduled_start_time) AT TIME ZONE 'America/Sao_Paulo'
 WHEN n.event='reminder_30min' THEN ((n.scheduled_date+n.scheduled_start_time) AT TIME ZONE 'America/Sao_Paulo')-interval '30 minutes'+interval '1 minute'
 ELSE 'infinity'::timestamptz END)
$$;
REVOKE ALL ON FUNCTION private.notification_send_deadline(public.notifications_logs) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.notification_send_deadline(public.notifications_logs) IS 'Single send eligibility deadline: 24 hours for cancellations; earlier of 24 hours or appointment start for new bookings; reminders expire after the minute exactly 30 minutes before start. At 10:00 start, 09:30 is allowed and 09:31 is expired. No reminder priority is implied.';
CREATE OR REPLACE FUNCTION private.notification_recovery_stop_reason(n public.notifications_logs) RETURNS text
 LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF n.created_at+interval '24 hours'<=clock_timestamp() THEN RETURN 'notification_retry_window_expired'; END IF;
 IF n.event IN ('new_booking','scheduled','reminder_30min') AND (
  private.notification_send_deadline(n)<=clock_timestamp() OR NOT EXISTS(
   SELECT 1 FROM public.appointments a WHERE a.id=n.appointment_id AND a.status='scheduled'
   AND a.date=n.scheduled_date AND a.start_time=n.scheduled_start_time)) THEN
  RETURN 'notification_schedule_changed_or_started';
 END IF;
 RETURN NULL;
END $$;
COMMENT ON FUNCTION private.notification_recovery_stop_reason(public.notifications_logs) IS 'Read-only validity shared by dispatch, preparation and recipient claims. Authorized cancellations remain eligible after start and end; obsolete reminders and bookings are skipped, not classified as delivery failures.';
CREATE OR REPLACE FUNCTION private.close_notification_dispatch(p_log_id uuid, p_error text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
 IF stop_reason IS NOT NULL THEN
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
 expires_at:=private.notification_send_deadline(n);
 UPDATE public.notifications_logs SET status='pending',
  error_msg=coalesce(nullif(left(p_error,500),''),n.error_msg,'notification_delivery_unconfirmed'),
  dispatch_claim_token=NULL,dispatch_lease_until=NULL,dispatch_started_at=NULL,
  dispatch_next_attempt_at=least(expires_at,greatest(clock_timestamp()+make_interval(secs=>delay_seconds),coalesce(next_recipient,clock_timestamp())))
 WHERE id=n.id;
 RETURN jsonb_build_object('state','pending','provider_accepted',false,'deliveries',coalesce(result->'deliveries','0'::jsonb));
END;
$function$
;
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
  IF private.notification_recovery_stop_reason(n) IS NOT NULL THEN RETURN NULL; END IF;
  IF (d.status='sending' AND d.last_attempt_at >= clock_timestamp()-interval '2 minutes')
    OR (d.status='error' AND d.next_attempt_at > clock_timestamp()) THEN RETURN NULL; END IF;
  UPDATE private.notification_deliveries SET status='sending',claim_token=token,
    attempts=attempts+1,last_attempt_at=clock_timestamp(),next_attempt_at=NULL,last_error=NULL WHERE id=d.id;
  RETURN jsonb_build_object('id',d.id,'claim_token',token,'idempotency_key',d.idempotency_key,'message',d.message);
END;
$function$
;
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
  IF private.notification_recovery_stop_reason(n) IS NOT NULL THEN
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
CREATE OR REPLACE FUNCTION private.dispatch_notification_recovery(p_limit integer DEFAULT 10, p_log_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
 SET statement_timeout TO '10s'
AS $function$
DECLARE n public.notifications_logs%ROWTYPE; target text; secret text; token uuid; request bigint; dispatched integer:=0; available integer;
BEGIN
 IF p_limit NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'invalid_notification_dispatch_limit'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('notification-dispatch-capacity',0)) THEN RETURN 0; END IF;
 IF EXISTS(SELECT 1 FROM private.external_service_cooldowns WHERE scope='notification_email' AND blocked_until>clock_timestamp()) THEN RETURN 0; END IF;
 PERFORM private.refresh_notification_recovery(p_log_id);
 SELECT greatest(0,20-count(*)::integer) INTO available FROM public.notifications_logs
 WHERE recovery_enabled AND dispatch_claim_token IS NOT NULL AND dispatch_lease_until>clock_timestamp() AND status IN ('pending','error');
 IF available=0 THEN RETURN 0; END IF;
 SELECT decrypted_secret INTO target FROM vault.decrypted_secrets WHERE name='NOTIFY_FUNCTION_URL';
 SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name='WEBHOOK_SECRET';
 IF nullif(target,'') IS NULL OR nullif(secret,'') IS NULL THEN RETURN 0; END IF;
 FOR n IN SELECT nl.* FROM public.notifications_logs nl WHERE recovery_enabled
  AND status IN ('pending','error') AND retry_stopped_at IS NULL AND dispatch_attempts<5
  AND dispatch_claim_token IS NULL AND dispatch_next_attempt_at<=clock_timestamp()
  AND (p_log_id IS NULL OR id=p_log_id)
  AND private.notification_recovery_stop_reason(nl) IS NULL
  ORDER BY dispatch_next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT least(p_limit,available)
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
$function$
;
COMMENT ON FUNCTION private.dispatch_notification_recovery(integer,uuid) IS 'Reserves due notification dispatches with a global cap of 20 live leases. Capacity is reused on completion rather than being restricted to ten jobs per minute. All event types retain FIFO eligibility and provider cooldowns; reminders receive no priority.';
CREATE FUNCTION public.continue_notification_recovery() RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='8s' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='notification-deliveries' AND active) THEN RETURN 0; END IF;
 RETURN private.dispatch_notification_recovery(20);
END $$;
REVOKE ALL ON FUNCTION public.continue_notification_recovery() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.continue_notification_recovery() TO service_role;
COMMENT ON FUNCTION public.continue_notification_recovery() IS 'After one worker completes, fills only available notification dispatch slots. The existing minute scheduler recovers lost callbacks and expired leases; no new worker or queue is created.';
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
  IF p_retry_after_seconds IS NOT NULL AND p_retry_after_seconds>0 THEN PERFORM private.defer_external_service('notification_email',p_retry_after_seconds); END IF;
  RETURN true;
END;
$function$
;
CREATE OR REPLACE FUNCTION private.enqueue_appointment_reminder_batch(p_limit integer DEFAULT 100)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '10s'
AS $function$
DECLARE
  appointment record;
  processed integer:=0;
  window_start timestamp:=date_trunc('minute',clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')+interval '30 minutes';
  window_end timestamp:=date_trunc('minute',clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')+interval '35 minutes';
BEGIN
  FOR appointment IN
    SELECT a.id FROM public.appointments a
    WHERE a.status='scheduled' AND a.reminder_sent=false
      AND a.date BETWEEN window_start::date AND window_end::date
      AND (a.date>window_start::date OR a.start_time>=window_start::time)
      AND (a.date<window_end::date OR a.start_time<=window_end::time)
      AND NOT EXISTS (
        SELECT 1 FROM public.notifications_logs n WHERE n.appointment_id=a.id AND n.event='reminder_30min'
          AND (n.status IN ('pending','sent','skipped') OR n.recovery_enabled OR n.retry_stopped_at IS NOT NULL)
          AND (n.scheduled_date IS NULL OR (n.scheduled_date=a.date AND n.scheduled_start_time=a.start_time))
      )
  ORDER BY a.date,a.start_time,a.id LIMIT least(greatest(p_limit,1),100)
  LOOP
    processed:=processed+1;
    PERFORM private.enqueue_notification(appointment.id,'reminder_30min',jsonb_build_object('id',appointment.id,'status','reminder_30min'));
  END LOOP;
  RETURN processed;
END;
$function$
;
COMMENT ON FUNCTION private.enqueue_appointment_reminder_batch(integer) IS 'Bounded minute-level reminder producer for the 30-35 minute window. Never creates an already obsolete reminder, never gives it queue priority, and retains one identity per appointment schedule.';

REVOKE ALL ON FUNCTION private.enqueue_appointment_reminder_batch(integer) FROM PUBLIC,anon,authenticated,service_role;
