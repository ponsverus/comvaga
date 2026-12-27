-- Publish the token-aware notifications Edge after expansion and before activation.
CREATE OR REPLACE FUNCTION private.enqueue_notification(p_appointment_id uuid, p_event text, p_record jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  log_id uuid;
  event_date date;
  event_time time;
  stable_key text;
  existing_status text;
BEGIN

  SELECT date,start_time INTO event_date,event_time FROM public.appointments WHERE id=p_appointment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'notification_appointment_not_found'; END IF;
  IF p_event='reminder_30min' THEN
    stable_key:='reminder_30min:'||p_appointment_id::text||':'||event_date::text||':'||event_time::text;
    INSERT INTO public.notifications_logs(appointment_id,event,status,dedupe_key,scheduled_date,scheduled_start_time,recovery_enabled)
      VALUES(p_appointment_id,p_event,'pending',stable_key,event_date,event_time,true)
      ON CONFLICT(dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id INTO log_id;
    IF log_id IS NULL THEN
      SELECT id,status INTO log_id,existing_status FROM public.notifications_logs WHERE dedupe_key=stable_key FOR UPDATE;
      IF existing_status IN ('pending','sent','skipped') OR EXISTS(SELECT 1 FROM public.notifications_logs WHERE id=log_id AND (recovery_enabled OR retry_stopped_at IS NOT NULL)) THEN RETURN log_id; END IF;
      UPDATE public.notifications_logs SET status='pending',error_msg=NULL,recovery_enabled=true,dispatch_next_attempt_at=clock_timestamp() WHERE id=log_id;
    END IF;
  ELSE
    INSERT INTO public.notifications_logs(appointment_id,event,status,scheduled_date,scheduled_start_time,recovery_enabled)
      VALUES(p_appointment_id,p_event,'pending',event_date,event_time,true) RETURNING id INTO log_id;
  END IF;
  PERFORM private.dispatch_notification_recovery(1,log_id);
  RETURN log_id;
END;
$function$
;
COMMENT ON FUNCTION private.enqueue_notification(uuid,text,jsonb) IS 'Persists new appointment email work before transport. Reuses reminder identities, immediately dispatches the new event, and leaves bounded retries to the minute scheduler. Existing historical errors are not enrolled.';
SELECT cron.schedule('notification-deliveries','* * * * *','SELECT private.dispatch_notification_recovery();');
