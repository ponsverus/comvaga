-- Preserve a trusted signup origin across asynchronous confirmation preparation.
-- No historical IPs are inferred; existing jobs keep their legacy fallback.
ALTER TABLE private.signup_confirmation_jobs
 ADD COLUMN request_ip inet,
 ADD COLUMN request_ip_expires_at timestamptz,
 ADD COLUMN origin_pending boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT signup_confirmation_origin CHECK(
  (request_ip IS NULL)=(request_ip_expires_at IS NULL)
  AND (NOT origin_pending OR request_ip IS NULL));
CREATE INDEX signup_confirmation_origin_expiry_idx ON private.signup_confirmation_jobs(request_ip_expires_at)
 WHERE request_ip_expires_at IS NOT NULL;
CREATE INDEX signup_confirmation_origin_pending_idx ON private.signup_confirmation_jobs(created_at)
 WHERE origin_pending;
COMMENT ON COLUMN private.signup_confirmation_jobs.request_ip IS
 'Ingress-validated visitor address used only for native Auth rate-limit forwarding. Private; never included in email, monitoring evidence, user metadata or browser responses. Cleared on terminal outcome or expiry.';
COMMENT ON COLUMN private.signup_confirmation_jobs.request_ip_expires_at IS
 'Fifteen-minute maximum forwarding lifetime from origin recording. Claims omit expired addresses; the existing worker refresh clears expired storage.';
COMMENT ON COLUMN private.signup_confirmation_jobs.origin_pending IS
 'New admissions wait for service-only origin recording before being claimed. An interrupted admission falls back without a forwarded address after two minutes, without consuming an attempt while waiting.';

CREATE OR REPLACE FUNCTION private.scrub_signup_confirmation_origin()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $function$
BEGIN
 IF NEW.status NOT IN ('pending','processing') OR NEW.request_ip_expires_at<=clock_timestamp() THEN
  NEW.request_ip:=NULL;
  NEW.request_ip_expires_at:=NULL;
 END IF;
 IF NEW.status NOT IN ('pending','processing') THEN NEW.origin_pending:=false; END IF;
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION private.scrub_signup_confirmation_origin() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER scrub_signup_confirmation_origin BEFORE INSERT OR UPDATE ON private.signup_confirmation_jobs
 FOR EACH ROW EXECUTE FUNCTION private.scrub_signup_confirmation_origin();
COMMENT ON FUNCTION private.scrub_signup_confirmation_origin() IS
 'Erases transient visitor IPs on all terminal queue transitions, including cancellation, lease exhaustion and acceptance, without changing email ownership or delivery state.';
COMMENT ON TRIGGER scrub_signup_confirmation_origin ON private.signup_confirmation_jobs IS
 'Scrubs transient forwarding addresses before a terminal or expired row is stored.';

CREATE OR REPLACE FUNCTION public.record_signup_confirmation_origin(p_user_id uuid,p_ip text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' SET statement_timeout TO '5s'
AS $function$
DECLARE address inet; changed integer;
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE insufficient_privilege USING message='service_role_required'; END IF;
 IF p_ip IS NOT NULL THEN
  IF length(p_ip)>45 OR strpos(p_ip,'/')>0 THEN RAISE invalid_parameter_value USING message='invalid_signup_origin'; END IF;
  BEGIN address:=p_ip::inet;
  EXCEPTION WHEN invalid_text_representation THEN RAISE invalid_parameter_value USING message='invalid_signup_origin'; END;
 END IF;
 -- One immutable origin for a newly created account. Retries and stale admissions
 -- cannot rewrite an origin or a job already claimed by another execution.
 UPDATE private.signup_confirmation_jobs SET request_ip=address,
  request_ip_expires_at=CASE WHEN address IS NOT NULL THEN clock_timestamp()+interval '15 minutes' ELSE NULL END,
  origin_pending=false,updated_at=clock_timestamp()
 WHERE auth_user_id=p_user_id AND origin_pending AND status='pending' AND attempts=0;
 GET DIAGNOSTICS changed=ROW_COUNT;
 RETURN changed=1;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_signup_confirmation_origin(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_signup_confirmation_origin(uuid,text) TO service_role;
COMMENT ON FUNCTION public.record_signup_confirmation_origin(uuid,text) IS
 'Service-only, one-time registration of the ingress-validated signup origin before immediate dispatch. A null address explicitly releases work without fabricating an IP. Late calls cannot overwrite a settled origin.';

CREATE OR REPLACE FUNCTION private.enqueue_signup_confirmation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
 IF TG_OP='UPDATE' AND OLD.raw_app_meta_data->>'comvaga_signup_confirmation'='true' THEN RETURN NEW; END IF;
 IF NEW.email_confirmed_at IS NULL AND NEW.deleted_at IS NULL AND nullif(NEW.email,'') IS NOT NULL
  AND NEW.raw_app_meta_data->>'comvaga_signup_confirmation'='true' THEN
  INSERT INTO private.signup_confirmation_jobs(auth_user_id,email_key,origin_pending)
  VALUES(NEW.id,md5(lower(btrim(NEW.email))),true) ON CONFLICT(auth_user_id) DO NOTHING;
 END IF;
 RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.refresh_signup_confirmation_jobs()
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE overdue_job record;
BEGIN
 -- Missing origin recording must not strand an otherwise durable signup.
 UPDATE private.signup_confirmation_jobs SET origin_pending=false
 WHERE origin_pending AND created_at<=clock_timestamp()-interval '2 minutes';
 UPDATE private.signup_confirmation_jobs SET request_ip=NULL,request_ip_expires_at=NULL
 WHERE request_ip_expires_at<=clock_timestamp();
 -- Never lock Auth rows while holding job locks.
 UPDATE private.signup_confirmation_jobs q SET status='canceled',last_error='account_no_longer_pending',
  claim_token=NULL,lease_until=NULL,message=NULL,native_token_hash=NULL,link_expires_at=NULL,
  finished_at=clock_timestamp(),updated_at=clock_timestamp()
 FROM auth.users u WHERE u.id=q.auth_user_id AND q.status IN ('pending','processing','dead_letter')
  AND (u.email_confirmed_at IS NOT NULL OR u.deleted_at IS NOT NULL OR md5(lower(btrim(coalesce(u.email,''))))<>q.email_key);
 UPDATE private.signup_confirmation_jobs SET status=CASE WHEN attempts>=5 THEN 'dead_letter' ELSE 'pending' END,
  claim_token=NULL,lease_until=NULL,last_error='worker_interrupted',
  next_attempt_at=clock_timestamp()+private.signup_confirmation_retry_delay(attempts),
  message=CASE WHEN attempts>=5 THEN NULL ELSE message END,
  native_token_hash=CASE WHEN attempts>=5 THEN NULL ELSE native_token_hash END,
  link_expires_at=CASE WHEN attempts>=5 THEN NULL ELSE link_expires_at END,
  finished_at=CASE WHEN attempts>=5 THEN clock_timestamp() ELSE NULL END,updated_at=clock_timestamp()
 WHERE status='processing' AND lease_until<=clock_timestamp();
 -- An unused preparation may be renewed safely; no provider ever received it.
 UPDATE private.signup_confirmation_jobs SET message=NULL,native_token_hash=NULL,link_expires_at=NULL,
  idempotency_key=NULL,last_error='preparation_expired',next_attempt_at=least(next_attempt_at,clock_timestamp()),
  updated_at=clock_timestamp()
 WHERE status='pending' AND link_expires_at<=clock_timestamp() AND send_started_at IS NULL AND attempts<5;
 UPDATE private.signup_confirmation_jobs SET status='dead_letter',last_error='confirmation_link_expired',
  message=NULL,native_token_hash=NULL,link_expires_at=NULL,finished_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE status='pending' AND link_expires_at<=clock_timestamp();
 FOR overdue_job IN SELECT * FROM private.signup_confirmation_jobs WHERE status='pending'
  AND next_attempt_at<clock_timestamp()-interval '15 minutes' LOOP
  PERFORM private.report_signup_confirmation_job(overdue_job.id,overdue_job.attempts,'worker_delayed',overdue_job.updated_at);
 END LOOP;
 UPDATE private.monitor_occurrences m SET status='resolved',resolved_at=clock_timestamp(),
  resolution_source='automatic',resolution_outcome='signup_confirmation_closed',resolution_note=NULL
 FROM private.signup_confirmation_jobs j WHERE m.case_key='signup_confirmation:'||j.id::text
  AND m.status='open' AND j.status IN ('accepted','canceled')
  AND (m.email_status='accepted' OR (m.email_status='pending' AND m.email_last_attempt_at IS NULL));
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_signup_confirmation_job(p_worker_secret text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE j private.signup_confirmation_jobs%ROWTYPE; address text;
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE insufficient_privilege USING message='service_role_required'; END IF;
 PERFORM private.assert_signup_confirmation_worker(p_worker_secret);
 PERFORM private.refresh_signup_confirmation_jobs();
 SELECT * INTO j FROM private.signup_confirmation_jobs WHERE status='pending' AND NOT origin_pending AND attempts<5
  AND next_attempt_at<=clock_timestamp() ORDER BY next_attempt_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT email INTO address FROM auth.users WHERE id=j.auth_user_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE private.signup_confirmation_jobs SET status='processing',claim_token=gen_random_uuid(),
  lease_until=clock_timestamp()+interval '2 minutes',attempts=attempts+1,updated_at=clock_timestamp()
 WHERE id=j.id RETURNING * INTO j;
 RETURN jsonb_build_object('id',j.id,'user_id',j.auth_user_id,'email',address,
  'claim_token',j.claim_token,'attempt',j.attempts,'has_message',j.message IS NOT NULL,
  'request_ip',CASE WHEN j.request_ip_expires_at>clock_timestamp() THEN host(j.request_ip) ELSE NULL END);
END;
$function$;

COMMENT ON FUNCTION private.enqueue_signup_confirmation() IS
 'Atomically enrolls a NEW trusted signup account and waits for its service-only origin handoff. Existing account retries do not replace the origin, profile, password or queue identity.';
COMMENT ON FUNCTION public.claim_signup_confirmation_job(text) IS
 'Authenticated worker claim with SKIP LOCKED and a fresh lease; waits for origin handoff, includes only an unexpired private IP, and preserves legacy/interrupted-admission fallback.';
