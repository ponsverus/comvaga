-- Expand first: compatible with the previous notification sender until its replacement is deployed.
ALTER TABLE public.notifications_logs
  ADD COLUMN dedupe_key text,
  ADD COLUMN scheduled_date date,
  ADD COLUMN scheduled_start_time time;
ALTER TABLE public.notifications_logs DROP CONSTRAINT notifications_logs_status_check;
ALTER TABLE public.notifications_logs ADD CONSTRAINT notifications_logs_status_check
  CHECK (status IN ('pending','sent','error','skipped'));
ALTER TABLE public.notifications_logs ADD CONSTRAINT notifications_logs_schedule_pair_check
  CHECK ((scheduled_date IS NULL) = (scheduled_start_time IS NULL));
CREATE UNIQUE INDEX notifications_logs_dedupe_key_idx ON public.notifications_logs(dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE TABLE private.notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_log_id uuid NOT NULL REFERENCES public.notifications_logs(id) ON DELETE CASCADE,
  recipient_key text NOT NULL,
  idempotency_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  message jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','accepted','error')),
  claim_token uuid,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz,
  next_attempt_at timestamptz,
  accepted_at timestamptz,
  provider_message_id text,
  last_error text,
  CONSTRAINT notification_deliveries_recipient_key UNIQUE(notification_log_id,recipient_key),
  CONSTRAINT notification_deliveries_claim_check CHECK ((status='sending')=(claim_token IS NOT NULL)),
  CONSTRAINT notification_deliveries_acceptance_check CHECK
    (status<>'accepted' OR (accepted_at IS NOT NULL AND nullif(btrim(provider_message_id),'') IS NOT NULL))
);
ALTER TABLE private.notification_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY notification_deliveries_admin ON private.notification_deliveries
  FOR ALL TO postgres USING (true) WITH CHECK (true);
REVOKE ALL ON TABLE private.notification_deliveries FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX notification_deliveries_stale_idx
  ON private.notification_deliveries ((coalesce(last_attempt_at,created_at)))
  WHERE status IN ('pending','sending');

CREATE OR REPLACE FUNCTION private.reconcile_notification_dispatch(p_log_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE
  n public.notifications_logs%ROWTYPE;
  total integer;
  accepted integer;
  failed integer;
  accepted_time timestamptz;
  failure text;
BEGIN
  SELECT * INTO n FROM public.notifications_logs WHERE id=p_log_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'notification_log_not_found'; END IF;
  SELECT count(*),count(*) FILTER(WHERE status='accepted'),count(*) FILTER(WHERE status='error'),
    max(accepted_at),left(string_agg(DISTINCT last_error,' | ') FILTER(WHERE status='error'),1000)
    INTO total,accepted,failed,accepted_time,failure
    FROM private.notification_deliveries WHERE notification_log_id=p_log_id;
  IF n.status='skipped' THEN
    RETURN jsonb_build_object('state','skipped','provider_accepted',false,'deliveries',total);
  END IF;
  IF total=0 THEN
    RETURN jsonb_build_object('state',n.status,'provider_accepted',n.status='sent','deliveries',0);
  END IF;
  IF accepted=total THEN
    UPDATE public.notifications_logs SET status='sent',sent_at=coalesce(sent_at,accepted_time),error_msg=NULL WHERE id=p_log_id;
    IF n.event='reminder_30min' THEN
      UPDATE public.appointments SET reminder_sent=true
        WHERE id=n.appointment_id AND status='scheduled' AND reminder_sent=false
          AND date=n.scheduled_date AND start_time=n.scheduled_start_time;
    END IF;
    RETURN jsonb_build_object('state','sent','provider_accepted',true,'deliveries',total);
  END IF;
  IF n.event='reminder_30min' AND NOT EXISTS (
    SELECT 1 FROM public.appointments a WHERE a.id=n.appointment_id AND a.status='scheduled'
      AND a.date=n.scheduled_date AND a.start_time=n.scheduled_start_time
      AND a.date+a.start_time > (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')
  ) THEN
    UPDATE public.notifications_logs SET status='skipped',error_msg='notification_schedule_changed' WHERE id=p_log_id;
    RETURN jsonb_build_object('state','skipped','provider_accepted',false,'deliveries',total);
  END IF;
  UPDATE public.notifications_logs SET status=CASE WHEN failed>0 THEN 'error' ELSE 'pending' END,
    error_msg=CASE WHEN failed>0 THEN coalesce(failure,'notification_delivery_failed') ELSE NULL END
    WHERE id=p_log_id;
  RETURN jsonb_build_object('state',CASE WHEN failed>0 THEN 'error' ELSE 'pending' END,
    'provider_accepted',false,'deliveries',total);
END;
$function$;
REVOKE ALL ON FUNCTION private.reconcile_notification_dispatch(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.prepare_notification_deliveries(
  p_log_id uuid,p_appointment_id uuid,p_event text,p_deliveries jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  n public.notifications_logs%ROWTYPE;
  d jsonb;
  items jsonb;
  normalized_event text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  SELECT * INTO n FROM public.notifications_logs WHERE id=p_log_id AND appointment_id=p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'notification_log_not_found'; END IF;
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
$function$;
REVOKE ALL ON FUNCTION public.prepare_notification_deliveries(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_notification_deliveries(uuid,uuid,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_notification_delivery(p_delivery_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  d private.notification_deliveries%ROWTYPE;
  n public.notifications_logs%ROWTYPE;
  token uuid:=gen_random_uuid();
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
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
$function$;
REVOKE ALL ON FUNCTION public.claim_notification_delivery(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_notification_delivery(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.finish_notification_delivery(
  p_delivery_id uuid,p_claim_token uuid,p_provider_id text,p_error text,p_retry_after_seconds integer DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  log_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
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
$function$;
REVOKE ALL ON FUNCTION public.finish_notification_delivery(uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_notification_delivery(uuid,uuid,text,text,integer) TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_notification_dispatch(p_log_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  RETURN private.reconcile_notification_dispatch(p_log_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.reconcile_notification_dispatch(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_notification_dispatch(uuid) TO service_role;

COMMENT ON COLUMN public.notifications_logs.dedupe_key IS 'Stable logical reminder identity across dispatch retries; null for independent status-change events and legacy rows.';
COMMENT ON COLUMN public.notifications_logs.scheduled_date IS 'Appointment date captured for this notification event; nullable only for legacy rows awaiting first preparation.';
COMMENT ON COLUMN public.notifications_logs.scheduled_start_time IS 'Appointment start time captured with scheduled_date to prevent an old reminder from confirming a new schedule.';
COMMENT ON CONSTRAINT notifications_logs_status_check ON public.notifications_logs IS 'Tracks dispatch state; skipped means an outdated notice was intentionally not sent and is not provider acceptance.';
COMMENT ON CONSTRAINT notifications_logs_schedule_pair_check ON public.notifications_logs IS 'Requires the captured date and start time to be both present or both absent.';
COMMENT ON INDEX public.notifications_logs_dedupe_key_idx IS 'Reuses one logical reminder event across retries while retaining independent status-change events.';
COMMENT ON TABLE private.notification_deliveries IS 'Private per-recipient appointment email ledger with frozen payloads, provider idempotency keys and delivery claims. Rows and stored recipient data are removed when their notification log is deleted.';
COMMENT ON COLUMN private.notification_deliveries.id IS 'Internal identity of one recipient delivery.';
COMMENT ON COLUMN private.notification_deliveries.notification_log_id IS 'Parent logical notification event and retention boundary.';
COMMENT ON COLUMN private.notification_deliveries.recipient_key IS 'Recipient role and user identity, fixed when the parent event is first prepared.';
COMMENT ON COLUMN private.notification_deliveries.idempotency_key IS 'Persisted OneSignal UUID reused for every attempt of this exact message.';
COMMENT ON COLUMN private.notification_deliveries.message IS 'Frozen recipient address, subject, HTML and delivery-policy flags; private and never returned to browser roles.';
COMMENT ON COLUMN private.notification_deliveries.status IS 'Per-recipient state; accepted requires explicit provider acceptance evidence.';
COMMENT ON COLUMN private.notification_deliveries.claim_token IS 'Unique ownership token for the current sending attempt; required for finalization.';
COMMENT ON COLUMN private.notification_deliveries.attempts IS 'Number of acquired delivery attempts, including recovery of expired claims.';
COMMENT ON COLUMN private.notification_deliveries.created_at IS 'Time the frozen recipient delivery was registered.';
COMMENT ON COLUMN private.notification_deliveries.last_attempt_at IS 'Start time of the latest claim and basis for the two-minute recovery lease.';
COMMENT ON COLUMN private.notification_deliveries.next_attempt_at IS 'Earliest retry time after failure, with a one-minute minimum and provider Retry-After when supplied.';
COMMENT ON COLUMN private.notification_deliveries.accepted_at IS 'Time the matching claim recorded provider acceptance; not proof of inbox delivery.';
COMMENT ON COLUMN private.notification_deliveries.provider_message_id IS 'Provider identifier returned for the accepted message.';
COMMENT ON COLUMN private.notification_deliveries.last_error IS 'Bounded transport or recovery error without message bodies or credentials.';
COMMENT ON CONSTRAINT notification_deliveries_pkey ON private.notification_deliveries IS 'Uniquely identifies each recipient delivery.';
COMMENT ON CONSTRAINT notification_deliveries_notification_log_id_fkey ON private.notification_deliveries IS 'Deletes private delivery payloads with their parent notification log.';
COMMENT ON CONSTRAINT notification_deliveries_idempotency_key_key ON private.notification_deliveries IS 'Prevents idempotency-key reuse across distinct recipient messages.';
COMMENT ON CONSTRAINT notification_deliveries_status_check ON private.notification_deliveries IS 'Restricts recipient delivery states to the supported workflow.';
COMMENT ON CONSTRAINT notification_deliveries_attempts_check ON private.notification_deliveries IS 'Prevents negative attempt counts.';
COMMENT ON CONSTRAINT notification_deliveries_recipient_key ON private.notification_deliveries IS 'Allows only one frozen message per recipient identity within an event.';
COMMENT ON CONSTRAINT notification_deliveries_claim_check ON private.notification_deliveries IS 'Requires a claim token exactly while the delivery is sending.';
COMMENT ON CONSTRAINT notification_deliveries_acceptance_check ON private.notification_deliveries IS 'Requires a provider message ID and timestamp before recording acceptance.';
COMMENT ON INDEX private.notification_deliveries_stale_idx IS 'Supports recovery of interrupted pending or sending deliveries on the existing notification cron.';
COMMENT ON INDEX private.notification_deliveries_pkey IS 'Primary lookup for recipient delivery claims and finalization.';
COMMENT ON INDEX private.notification_deliveries_idempotency_key_key IS 'Keeps provider message keys unique across logical recipient deliveries.';
COMMENT ON INDEX private.notification_deliveries_recipient_key IS 'Finds the frozen recipient list of a logical event and prevents duplicate registration.';
COMMENT ON POLICY notification_deliveries_admin ON private.notification_deliveries IS 'Allows direct maintenance only to postgres; application delivery access is through service-only functions.';
COMMENT ON TABLE public.notifications_logs IS 'Records logical appointment email events and dispatch summaries. New events retain schedule identity and private per-recipient evidence; legacy rows continue to use transport-response reconciliation.';
COMMENT ON FUNCTION private.reconcile_notification_dispatch(uuid) IS 'Aggregates recipient evidence into the parent dispatch state and confirms reminders only for the captured schedule. Never infers acceptance from transport success alone.';
COMMENT ON FUNCTION public.prepare_notification_deliveries(uuid,uuid,text,jsonb) IS 'Service-only preparation of one logical appointment notification. Atomically freezes its complete recipient list and messages; repeated preparation reuses existing identities and payloads.';
COMMENT ON FUNCTION public.claim_notification_delivery(uuid) IS 'Service-only acquisition of one unsent recipient delivery with a fresh ownership token. Preserves the provider key, honors retry timing and refuses expired logical events.';
COMMENT ON FUNCTION public.finish_notification_delivery(uuid,uuid,text,text,integer) IS 'Service-only recording of provider acceptance or failure for the matching current claim. Reconciles the parent atomically and ignores obsolete claims.';
COMMENT ON FUNCTION public.reconcile_notification_dispatch(uuid) IS 'Service-only wrapper that returns the reconciled state of one appointment notification event.';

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
    where status in ('pending','sending')
      and coalesce(last_attempt_at,created_at) < clock_timestamp()-interval '2 minutes';
  for pending_log in
    select nl.id from public.notifications_logs nl
    where (nl.status='pending' or (nl.status='sent' and nl.event='reminder_30min' and exists (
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
    where not exists (select 1 from private.notification_deliveries d where d.notification_log_id=nl.id)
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
  where nl.status = 'pending'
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
  where nl.status = 'pending'
    and not exists (select 1 from private.notification_deliveries d where d.notification_log_id=nl.id)
    and nl.request_id is null
    and nl.created_at < now() - interval '6 hours';
end;
$function$;
COMMENT ON FUNCTION public.fn_reconcile_notification_logs() IS 'Recovers interrupted per-recipient attempts and aggregates their acceptance evidence on the existing cron. Retains pg_net response reconciliation only for legacy events without a recipient ledger.';
