-- Preserve the existing delivery identity, expiry rules, leases and provider cooldown.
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
  -- A different worker may have registered a provider pause after dispatch reservation.
  IF EXISTS(SELECT 1 FROM private.external_service_cooldowns
    WHERE scope='notification_email' AND blocked_until>clock_timestamp()) THEN RETURN NULL; END IF;
  UPDATE private.notification_deliveries SET status='sending',claim_token=token,
    attempts=attempts+1,last_attempt_at=clock_timestamp(),next_attempt_at=NULL,last_error=NULL WHERE id=d.id;
  RETURN jsonb_build_object('id',d.id,'claim_token',token,'idempotency_key',d.idempotency_key,'message',d.message);
END;
$function$
;

CREATE OR REPLACE FUNCTION private.close_notification_dispatch(p_log_id uuid, p_error text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE n public.notifications_logs%ROWTYPE; result jsonb; stop_reason text; next_recipient timestamptz; delay_seconds integer; expires_at timestamptz; cooldown_until timestamptz;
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
 -- A normally completed worker that could not claim any due recipient solely
 -- because of a recorded provider pause must not exhaust a reserved round.
 IF p_error IS NULL AND n.dispatch_started_at IS NOT NULL AND n.dispatch_attempts>0
  AND NOT EXISTS(SELECT 1 FROM private.notification_deliveries
   WHERE notification_log_id=n.id AND last_attempt_at>=n.dispatch_started_at)
  AND EXISTS(SELECT 1 FROM private.notification_deliveries
   WHERE notification_log_id=n.id AND status<>'accepted'
    AND (status='pending' OR (status='error' AND next_attempt_at<=clock_timestamp())
      OR (status='sending' AND last_attempt_at<clock_timestamp()-interval '2 minutes'))) THEN
  SELECT blocked_until INTO cooldown_until FROM private.external_service_cooldowns
   WHERE scope='notification_email' AND blocked_until>clock_timestamp();
  IF FOUND THEN
   UPDATE public.notifications_logs SET status='pending',dispatch_attempts=dispatch_attempts-1,
    dispatch_claim_token=NULL,dispatch_lease_until=NULL,dispatch_started_at=NULL,
    dispatch_next_attempt_at=least(private.notification_send_deadline(n),cooldown_until)
    WHERE id=n.id;
   RETURN jsonb_build_object('state','pending','provider_accepted',false,'deliveries',coalesce(result->'deliveries','0'::jsonb));
  END IF;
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

COMMENT ON COLUMN public.notifications_logs.dispatch_attempts IS 'HTTP dispatch attempts, including failed transport before Edge startup; maximum five. A completed round with no due recipient claimed due to an active provider pause releases its reservation.';
