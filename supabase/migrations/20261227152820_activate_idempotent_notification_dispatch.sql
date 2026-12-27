-- Activate only after the new notifications Edge is published.
CREATE OR REPLACE FUNCTION private.enqueue_notification(p_appointment_id uuid,p_event text,p_record jsonb DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  target_url text;
  secret text;
  log_id uuid;
  v_request_id bigint;
  event_date date;
  event_time time;
  stable_key text;
  existing_status text;
BEGIN
  SELECT decrypted_secret INTO target_url FROM vault.decrypted_secrets WHERE name='NOTIFY_FUNCTION_URL' LIMIT 1;
  IF nullif(target_url,'') IS NULL THEN RETURN NULL; END IF;
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name='WEBHOOK_SECRET' LIMIT 1;
  SELECT date,start_time INTO event_date,event_time FROM public.appointments WHERE id=p_appointment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'notification_appointment_not_found'; END IF;
  IF p_event='reminder_30min' THEN
    stable_key:='reminder_30min:'||p_appointment_id::text||':'||event_date::text||':'||event_time::text;
    INSERT INTO public.notifications_logs(appointment_id,event,status,dedupe_key,scheduled_date,scheduled_start_time)
      VALUES(p_appointment_id,p_event,'pending',stable_key,event_date,event_time)
      ON CONFLICT(dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id INTO log_id;
    IF log_id IS NULL THEN
      SELECT id,status INTO log_id,existing_status FROM public.notifications_logs WHERE dedupe_key=stable_key FOR UPDATE;
      IF existing_status IN ('pending','sent','skipped') THEN RETURN log_id; END IF;
      UPDATE public.notifications_logs SET status='pending',error_msg=NULL WHERE id=log_id;
    END IF;
  ELSE
    INSERT INTO public.notifications_logs(appointment_id,event,status,scheduled_date,scheduled_start_time)
      VALUES(p_appointment_id,p_event,'pending',event_date,event_time) RETURNING id INTO log_id;
  END IF;
  BEGIN
    SELECT net.http_post(url:=target_url,
    headers:=jsonb_build_object('Content-Type','application/json','x-webhook-secret',coalesce(secret,'')),
    body:=jsonb_build_object('record',coalesce(p_record,jsonb_build_object('id',p_appointment_id)),
      'log_id',log_id,'event',p_event),timeout_milliseconds:=45000) INTO v_request_id;
    UPDATE public.notifications_logs SET request_id=v_request_id WHERE id=log_id;
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.notifications_logs SET status='error',error_msg=left('enqueue_failed: '||SQLERRM,1000) WHERE id=log_id;
  END;
  RETURN log_id;
END;
$function$;
COMMENT ON FUNCTION private.enqueue_notification(uuid,text,jsonb) IS
  'Enqueues an appointment email dispatch with a 45-second transport budget. Retries reuse the same reminder log and recipient identities for the captured schedule; other status transitions remain independent events.';

CREATE OR REPLACE FUNCTION public.send_appointment_reminders()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET statement_timeout TO '10s' AS $function$
DECLARE
  appointment record;
  window_start timestamp:=(now() AT TIME ZONE 'America/Sao_Paulo')+interval '15 minutes';
  window_end timestamp:=(now() AT TIME ZONE 'America/Sao_Paulo')+interval '35 minutes';
BEGIN
  FOR appointment IN
    SELECT a.id FROM public.appointments a
    WHERE a.status='scheduled' AND a.reminder_sent=false
      AND a.date BETWEEN window_start::date AND window_end::date
      AND (a.date>window_start::date OR a.start_time>=window_start::time)
      AND (a.date<window_end::date OR a.start_time<=window_end::time)
      AND NOT EXISTS (
        SELECT 1 FROM public.notifications_logs n WHERE n.appointment_id=a.id AND n.event='reminder_30min'
          AND n.status IN ('pending','sent','skipped')
          AND (n.scheduled_date IS NULL OR (n.scheduled_date=a.date AND n.scheduled_start_time=a.start_time))
      )
  LOOP
    PERFORM private.enqueue_notification(appointment.id,'reminder_30min',jsonb_build_object('id',appointment.id,'status','reminder_30min'));
  END LOOP;
END;
$function$;
COMMENT ON FUNCTION public.send_appointment_reminders() IS
  'Enqueues unsent reminders in the existing 15-to-35-minute window. Suppresses active or completed notices for the same schedule, preserves legacy suppression, and reuses failed logical events for safe per-recipient retries.';
