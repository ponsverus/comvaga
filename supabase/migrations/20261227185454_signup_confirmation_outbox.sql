-- Transactional outbox for NEW trusted signup accounts. No historical enrollment.
CREATE TABLE private.signup_confirmation_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
 email_key text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','accepted','canceled','dead_letter')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 claim_token uuid, lease_until timestamptz,
 message jsonb, idempotency_key uuid, native_token_hash text, link_expires_at timestamptz,
 send_started_at timestamptz, provider_message_id text, last_error text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 CONSTRAINT signup_confirmation_claim CHECK(
  (status='processing' AND claim_token IS NOT NULL AND lease_until IS NOT NULL)
  OR (status<>'processing' AND claim_token IS NULL AND lease_until IS NULL)),
 CONSTRAINT signup_confirmation_message CHECK(
  (message IS NULL AND native_token_hash IS NULL AND link_expires_at IS NULL)
  OR (message IS NOT NULL AND native_token_hash IS NOT NULL AND link_expires_at IS NOT NULL AND idempotency_key IS NOT NULL)),
 CONSTRAINT signup_confirmation_acceptance CHECK(status<>'accepted' OR nullif(btrim(provider_message_id),'') IS NOT NULL)
);
ALTER TABLE private.signup_confirmation_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY signup_confirmation_jobs_admin ON private.signup_confirmation_jobs FOR ALL TO postgres USING(true) WITH CHECK(true);
REVOKE ALL ON private.signup_confirmation_jobs FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX signup_confirmation_jobs_due_idx ON private.signup_confirmation_jobs(next_attempt_at,created_at) WHERE status='pending';
CREATE INDEX signup_confirmation_jobs_lease_idx ON private.signup_confirmation_jobs(lease_until) WHERE status='processing';
CREATE INDEX signup_confirmation_jobs_active_idx ON private.signup_confirmation_jobs(auth_user_id) WHERE status IN ('pending','processing','dead_letter');
CREATE INDEX signup_confirmation_jobs_retention_idx ON private.signup_confirmation_jobs(finished_at) WHERE status IN ('accepted','canceled','dead_letter');

CREATE OR REPLACE FUNCTION private.signup_confirmation_retry_delay(p_attempt integer)
RETURNS interval LANGUAGE sql IMMUTABLE SET search_path TO '' AS $function$
 SELECT CASE p_attempt WHEN 1 THEN interval '30 seconds' WHEN 2 THEN interval '60 seconds'
  WHEN 3 THEN interval '90 seconds' ELSE interval '120 seconds' END;
$function$;

CREATE OR REPLACE FUNCTION private.assert_signup_confirmation_worker(p_secret text)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE expected text;
BEGIN
 SELECT decrypted_secret INTO expected FROM vault.decrypted_secrets WHERE name='SIGNUP_CONFIRMATION_WORKER_SECRET';
 IF nullif(p_secret,'') IS NULL OR nullif(expected,'') IS NULL OR p_secret IS DISTINCT FROM expected THEN
  RAISE insufficient_privilege USING message='invalid_signup_worker_secret';
 END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION private.report_signup_confirmation_job(
 p_job_id uuid,p_attempts integer,p_reason text,p_last_attempt timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $function$
BEGIN
 INSERT INTO private.monitor_occurrences AS current_case(case_key,rule_code,business_id,evidence)
 VALUES('signup_confirmation:'||p_job_id::text,'signup_confirmation_pending',NULL,
  jsonb_build_object('job_id',p_job_id,'last_attempt_at',p_last_attempt,'reason',p_reason,'attempts',p_attempts))
 ON CONFLICT(case_key) DO UPDATE SET last_seen_at=clock_timestamp(),
  evidence=CASE WHEN current_case.email_last_attempt_at IS NULL THEN excluded.evidence ELSE current_case.evidence END
 WHERE current_case.status='open';
END;
$function$;

CREATE OR REPLACE FUNCTION private.refresh_signup_confirmation_jobs()
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE overdue_job record;
BEGIN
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
 SELECT * INTO j FROM private.signup_confirmation_jobs WHERE status='pending' AND attempts<5
  AND next_attempt_at<=clock_timestamp() ORDER BY next_attempt_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT email INTO address FROM auth.users WHERE id=j.auth_user_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE private.signup_confirmation_jobs SET status='processing',claim_token=gen_random_uuid(),
  lease_until=clock_timestamp()+interval '2 minutes',attempts=attempts+1,updated_at=clock_timestamp()
 WHERE id=j.id RETURNING * INTO j;
 RETURN jsonb_build_object('id',j.id,'user_id',j.auth_user_id,'email',address,
  'claim_token',j.claim_token,'attempt',j.attempts,'has_message',j.message IS NOT NULL);
END;
$function$;

CREATE OR REPLACE FUNCTION public.capture_signup_confirmation_message(
 p_user_id uuid,p_message jsonb,p_native_token_hash text,p_idempotency_key uuid,p_generated_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE j private.signup_confirmation_jobs%ROWTYPE; u auth.users%ROWTYPE; ttl integer;
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE insufficient_privilege USING message='service_role_required'; END IF;
 SELECT * INTO j FROM private.signup_confirmation_jobs WHERE auth_user_id=p_user_id
  AND status IN ('pending','processing') FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('handled',false); END IF;
 IF j.message IS NOT NULL AND
  (j.native_token_hash=p_native_token_hash OR j.send_started_at IS NOT NULL) THEN
  RETURN jsonb_build_object('handled',j.native_token_hash=p_native_token_hash,'job_id',j.id);
 END IF;
 SELECT * INTO u FROM auth.users WHERE id=j.auth_user_id;
 IF NOT FOUND OR u.email_confirmed_at IS NOT NULL OR u.deleted_at IS NOT NULL
  OR md5(lower(btrim(coalesce(u.email,''))))<>j.email_key OR nullif(p_native_token_hash,'') IS NULL
 THEN RETURN jsonb_build_object('handled',false); END IF;
 SELECT decrypted_secret::integer INTO ttl FROM vault.decrypted_secrets WHERE name='SIGNUP_CONFIRMATION_OTP_EXPIRY_SECONDS';
 IF ttl IS NULL OR ttl<60 OR ttl>86400 OR p_generated_at IS NULL
  OR abs(extract(epoch FROM clock_timestamp()-p_generated_at))>300
 THEN RAISE EXCEPTION 'signup_link_lifetime_configuration_missing'; END IF;
 IF jsonb_typeof(p_message) IS DISTINCT FROM 'object' OR pg_column_size(p_message)>100000
  OR p_message->>'to' IS DISTINCT FROM u.email OR nullif(p_message->>'subject','') IS NULL
  OR nullif(p_message->>'html','') IS NULL OR jsonb_typeof(p_message->'subject') IS DISTINCT FROM 'string'
  OR jsonb_typeof(p_message->'html') IS DISTINCT FROM 'string'
  OR p_message->'includeUnsubscribed' IS DISTINCT FROM 'true'::jsonb
  OR p_message->'disableClickTracking' IS DISTINCT FROM 'true'::jsonb OR p_idempotency_key IS NULL
 THEN RAISE EXCEPTION 'invalid_signup_confirmation_message'; END IF;
 -- The signed native hook is inside an uncommitted Auth transaction. Persist
 -- its message here and check the COMMITTED native token immediately before send.
 UPDATE private.signup_confirmation_jobs SET message=jsonb_build_object('to',p_message->>'to',
  'subject',p_message->>'subject','html',p_message->>'html','preheader',coalesce(p_message->>'preheader',''),
  'includeUnsubscribed',true,'disableClickTracking',true),native_token_hash=p_native_token_hash,
  idempotency_key=p_idempotency_key,
  link_expires_at=least(p_generated_at,clock_timestamp())+make_interval(secs=>ttl)-interval '30 seconds',
  updated_at=clock_timestamp() WHERE id=j.id;
 RETURN jsonb_build_object('handled',true,'job_id',j.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.begin_signup_confirmation_send(p_worker_secret text,p_job_id uuid,p_claim_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE j private.signup_confirmation_jobs%ROWTYPE; u auth.users%ROWTYPE; reason text;
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE insufficient_privilege USING message='service_role_required'; END IF;
 PERFORM private.assert_signup_confirmation_worker(p_worker_secret);
 SELECT * INTO j FROM private.signup_confirmation_jobs WHERE id=p_job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'processing' OR j.claim_token IS DISTINCT FROM p_claim_token
  OR j.lease_until<=clock_timestamp() THEN RETURN NULL; END IF;
 SELECT * INTO u FROM auth.users WHERE id=j.auth_user_id;
 IF NOT FOUND OR u.email_confirmed_at IS NOT NULL OR u.deleted_at IS NOT NULL
  OR md5(lower(btrim(coalesce(u.email,''))))<>j.email_key THEN reason:='account_no_longer_pending';
 ELSIF j.message IS NULL THEN RAISE EXCEPTION 'signup_message_not_prepared';
 ELSIF u.confirmation_token IS DISTINCT FROM j.native_token_hash THEN reason:='confirmation_link_replaced';
 ELSIF j.link_expires_at<=clock_timestamp() THEN reason:='confirmation_link_expired'; END IF;
 IF reason IS NOT NULL THEN
  IF reason IN ('confirmation_link_expired','confirmation_link_replaced') AND j.send_started_at IS NULL THEN
   IF reason='confirmation_link_replaced' THEN reason:='native_confirmation_not_committed'; END IF;
   IF j.attempts<5 THEN
    UPDATE private.signup_confirmation_jobs SET status='pending',claim_token=NULL,lease_until=NULL,
     message=NULL,native_token_hash=NULL,link_expires_at=NULL,idempotency_key=NULL,last_error=reason,
     next_attempt_at=clock_timestamp()+private.signup_confirmation_retry_delay(j.attempts),
     updated_at=clock_timestamp() WHERE id=j.id;
    RETURN jsonb_build_object('state','reprepare');
   END IF;
  END IF;
  UPDATE private.signup_confirmation_jobs SET
   status=CASE WHEN reason='account_no_longer_pending' THEN 'canceled' ELSE 'dead_letter' END,
   last_error=reason,claim_token=NULL,lease_until=NULL,message=NULL,native_token_hash=NULL,link_expires_at=NULL,
   finished_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=j.id;
  RETURN jsonb_build_object('state','stopped');
 END IF;
 UPDATE private.signup_confirmation_jobs SET send_started_at=coalesce(send_started_at,clock_timestamp()),
  updated_at=clock_timestamp() WHERE id=j.id;
 RETURN jsonb_build_object('state','ready','message',j.message,'idempotency_key',j.idempotency_key);
END;
$function$;

CREATE OR REPLACE FUNCTION public.finish_signup_confirmation_job(
 p_worker_secret text,p_job_id uuid,p_claim_token uuid,p_provider_id text DEFAULT NULL,
 p_error text DEFAULT NULL,p_retry_after integer DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE j private.signup_confirmation_jobs%ROWTYPE; safe_error text;
 accepted_id text:=nullif(btrim(p_provider_id),''); terminal boolean;
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE insufficient_privilege USING message='service_role_required'; END IF;
 PERFORM private.assert_signup_confirmation_worker(p_worker_secret);
 IF (accepted_id IS NULL)=(nullif(p_error,'') IS NULL) THEN RAISE EXCEPTION 'invalid_signup_result'; END IF;
 SELECT * INTO j FROM private.signup_confirmation_jobs WHERE id=p_job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'processing' OR j.claim_token IS DISTINCT FROM p_claim_token
  OR j.lease_until<=clock_timestamp() THEN RETURN false; END IF;
 safe_error:=CASE WHEN p_error IN ('link_preparation_failed','onesignal_timeout','onesignal_network',
  'onesignal_http','onesignal_recipient','onesignal_invalid_response','onesignal_configuration',
  'worker_interrupted') THEN p_error WHEN p_error IS NOT NULL THEN 'signup_confirmation_failed' ELSE NULL END;
 terminal:=accepted_id IS NOT NULL OR j.attempts>=5;
 UPDATE private.signup_confirmation_jobs SET
  status=CASE WHEN accepted_id IS NOT NULL THEN 'accepted' WHEN terminal THEN 'dead_letter' ELSE 'pending' END,
  provider_message_id=accepted_id,last_error=safe_error,claim_token=NULL,lease_until=NULL,
  next_attempt_at=clock_timestamp()+greatest(private.signup_confirmation_retry_delay(j.attempts),
   make_interval(secs=>greatest(0,least(coalesce(p_retry_after,0),86400)))),
  message=CASE WHEN terminal THEN NULL ELSE message END,native_token_hash=CASE WHEN terminal THEN NULL ELSE native_token_hash END,
  link_expires_at=CASE WHEN terminal THEN NULL ELSE link_expires_at END,
  finished_at=CASE WHEN terminal THEN clock_timestamp() ELSE NULL END,updated_at=clock_timestamp() WHERE id=j.id;
 RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION private.capture_signup_confirmation_failure()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
 IF NEW.status='dead_letter' AND OLD.status IS DISTINCT FROM NEW.status THEN
  PERFORM private.report_signup_confirmation_job(NEW.id,NEW.attempts,NEW.last_error,NEW.updated_at);
 END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER capture_signup_confirmation_failure AFTER UPDATE OF status ON private.signup_confirmation_jobs
 FOR EACH ROW EXECUTE FUNCTION private.capture_signup_confirmation_failure();

CREATE OR REPLACE FUNCTION private.dispatch_signup_confirmation_jobs()
RETURNS bigint LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE target text; secret text; request_id bigint;
BEGIN
 PERFORM private.refresh_signup_confirmation_jobs();
 IF NOT EXISTS(SELECT 1 FROM private.signup_confirmation_jobs WHERE status='pending' AND attempts<5
  AND next_attempt_at<=clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT decrypted_secret INTO target FROM vault.decrypted_secrets WHERE name='SUPABASE_PROJECT_URL';
 SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name='SIGNUP_CONFIRMATION_WORKER_SECRET';
 IF nullif(target,'') IS NULL OR nullif(secret,'') IS NULL THEN RAISE EXCEPTION 'signup_dispatch_configuration_missing'; END IF;
 SELECT net.http_post(url:=rtrim(target,'/')||'/functions/v1/process-signup-confirmations',
  headers:=jsonb_build_object('Content-Type','application/json','x-signup-worker-secret',secret),
  body:='{}'::jsonb,timeout_milliseconds:=120000) INTO request_id;
 RETURN request_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.dispatch_signup_confirmations(p_user_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE insufficient_privilege USING message='service_role_required'; END IF;
 IF p_user_id IS NULL THEN RAISE EXCEPTION 'signup_user_required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM private.signup_confirmation_jobs WHERE auth_user_id=p_user_id AND status='pending') THEN RETURN NULL; END IF;
 RETURN private.dispatch_signup_confirmation_jobs();
END;
$function$;

CREATE OR REPLACE FUNCTION private.enqueue_signup_confirmation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
 IF TG_OP='UPDATE' AND OLD.raw_app_meta_data->>'comvaga_signup_confirmation'='true' THEN RETURN NEW; END IF;
 IF NEW.email_confirmed_at IS NULL AND NEW.deleted_at IS NULL AND nullif(NEW.email,'') IS NOT NULL
  AND NEW.raw_app_meta_data->>'comvaga_signup_confirmation'='true' THEN
  INSERT INTO private.signup_confirmation_jobs(auth_user_id,email_key)
  VALUES(NEW.id,md5(lower(btrim(NEW.email)))) ON CONFLICT(auth_user_id) DO NOTHING;
 END IF;
 RETURN NEW;
END;
$function$;
CREATE TRIGGER on_auth_user_signup_confirmation AFTER INSERT OR UPDATE OF raw_app_meta_data ON auth.users
 FOR EACH ROW EXECUTE FUNCTION private.enqueue_signup_confirmation();
REVOKE ALL ON FUNCTION private.enqueue_signup_confirmation() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.enqueue_signup_confirmation() IS 'Enqueues initial confirmation when trusted app metadata first opts the account in. Native admin creation updates that metadata inside its account creation transaction; no network call or historical backfill occurs.';
COMMENT ON TRIGGER on_auth_user_signup_confirmation ON auth.users IS 'Records durable initial confirmation work without changing the existing profile and onboarding trigger.';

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
    where n.status = 'error'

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

CREATE OR REPLACE FUNCTION private.cleanup_logs_and_rate_limits()
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
 SET statement_timeout TO '12s'
AS $function$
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
  ON CONFLICT (bucket, path) DO NOTHING;

  DELETE FROM private.gallery_upload_slots
  WHERE expires_at IS NULL
    AND quota_date < (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1;
$function$
;

REVOKE ALL ON FUNCTION private.signup_confirmation_retry_delay(integer) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.signup_confirmation_retry_delay(integer) IS 'Defines short progressive retry waits compatible with the configured ten-minute native confirmation lifetime.';

REVOKE ALL ON FUNCTION private.assert_signup_confirmation_worker(text) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.assert_signup_confirmation_worker(text) IS 'Validates the dedicated Vault credential without returning it.';

REVOKE ALL ON FUNCTION private.report_signup_confirmation_job(uuid,integer,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.report_signup_confirmation_job(uuid,integer,text,timestamptz) IS 'Registers one central case per signup job. Evidence is frozen after the first email attempt to preserve message idempotency.';

REVOKE ALL ON FUNCTION private.refresh_signup_confirmation_jobs() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.refresh_signup_confirmation_jobs() IS 'Cancels obsolete account work, recovers expired leases, expires frozen links and reports overdue processing without making provider calls.';

REVOKE ALL ON FUNCTION public.claim_signup_confirmation_job(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_signup_confirmation_job(text) TO service_role;
COMMENT ON FUNCTION public.claim_signup_confirmation_job(text) IS 'Claims one due initial confirmation using SKIP LOCKED, a fresh ownership token and a two-minute lease. Counts only the job actually claimed.';

REVOKE ALL ON FUNCTION public.capture_signup_confirmation_message(uuid,jsonb,text,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.capture_signup_confirmation_message(uuid,jsonb,text,uuid,timestamptz) TO service_role;
COMMENT ON FUNCTION public.capture_signup_confirmation_message(uuid,jsonb,text,uuid,timestamptz) IS 'Persists a verified native signup hook before external delivery. Freezes content, provider identity and expiry; the committed native token is checked separately before send.';

REVOKE ALL ON FUNCTION public.begin_signup_confirmation_send(text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.begin_signup_confirmation_send(text,uuid,uuid) TO service_role;
COMMENT ON FUNCTION public.begin_signup_confirmation_send(text,uuid,uuid) IS 'Rechecks current ownership, account, native token and expiry before returning the frozen email. Never replaces a token after an uncertain send.';

REVOKE ALL ON FUNCTION public.finish_signup_confirmation_job(text,uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.finish_signup_confirmation_job(text,uuid,uuid,text,text,integer) TO service_role;
COMMENT ON FUNCTION public.finish_signup_confirmation_job(text,uuid,uuid,text,text,integer) IS 'Records explicit provider acceptance or a bounded safe failure for the current live claim. Clears bearer material at terminal outcomes and stops after at most five claims.';

REVOKE ALL ON FUNCTION private.capture_signup_confirmation_failure() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.capture_signup_confirmation_failure() IS 'Registers terminal initial-confirmation failures with the existing monitoring central.';

REVOKE ALL ON FUNCTION private.dispatch_signup_confirmation_jobs() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.dispatch_signup_confirmation_jobs() IS 'Calls this project worker only when jobs are due, using a dedicated Vault credential and the existing project URL configuration.';

REVOKE ALL ON FUNCTION public.dispatch_signup_confirmations(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.dispatch_signup_confirmations(uuid) TO service_role;
COMMENT ON FUNCTION public.dispatch_signup_confirmations(uuid) IS 'Service-only request to process a newly created account promptly. Failure to dispatch cannot erase the durable job.';

COMMENT ON TABLE private.signup_confirmation_jobs IS 'Private transactional outbox for initial confirmation of new trusted signup accounts. Tracks email processing separately from account confirmation and onboarding; historical accounts are never enrolled automatically.';
COMMENT ON COLUMN private.signup_confirmation_jobs.id IS 'Identity of one initial confirmation job.';
COMMENT ON COLUMN private.signup_confirmation_jobs.auth_user_id IS 'Owning Auth account; hard deletion cascades to the job and its private bearer material.';
COMMENT ON COLUMN private.signup_confirmation_jobs.email_key IS 'Digest of the original normalized address, used to stop work after an address change.';
COMMENT ON COLUMN private.signup_confirmation_jobs.status IS 'Email work lifecycle, independent of whether the user clicks a link.';
COMMENT ON COLUMN private.signup_confirmation_jobs.attempts IS 'Number of executions actually claimed, including interrupted executions; maximum five.';
COMMENT ON COLUMN private.signup_confirmation_jobs.next_attempt_at IS 'Earliest permitted retry time; provider Retry-After is also honored.';
COMMENT ON COLUMN private.signup_confirmation_jobs.claim_token IS 'Ownership token for the current processing attempt.';
COMMENT ON COLUMN private.signup_confirmation_jobs.lease_until IS 'Deadline after which an interrupted processing attempt may be recovered.';
COMMENT ON COLUMN private.signup_confirmation_jobs.message IS 'Private frozen recipient, subject, HTML and policy. May contain a native short-lived link and code, never a password. Cleared at terminal outcomes.';
COMMENT ON COLUMN private.signup_confirmation_jobs.idempotency_key IS 'Stable OneSignal UUID reused for this exact frozen message after uncertain responses.';
COMMENT ON COLUMN private.signup_confirmation_jobs.native_token_hash IS 'Native Supabase confirmation hash used to detect replacement. Treated as bearer material and cleared at terminal outcomes.';
COMMENT ON COLUMN private.signup_confirmation_jobs.link_expires_at IS 'Conservative deadline based on the signed hook time, configured Auth OTP expiry and a thirty-second safety margin.';
COMMENT ON COLUMN private.signup_confirmation_jobs.send_started_at IS 'First time a live claim obtained permission to send; not evidence of provider acceptance.';
COMMENT ON COLUMN private.signup_confirmation_jobs.provider_message_id IS 'Explicit OneSignal acceptance identifier; not proof of inbox delivery.';
COMMENT ON COLUMN private.signup_confirmation_jobs.last_error IS 'Closed-set failure category; never a provider response body, address, password or link.';
COMMENT ON COLUMN private.signup_confirmation_jobs.created_at IS 'Time the account creation transaction recorded this job.';
COMMENT ON COLUMN private.signup_confirmation_jobs.updated_at IS 'Latest work state transition.';
COMMENT ON COLUMN private.signup_confirmation_jobs.finished_at IS 'Terminal outcome time and thirty-day retention boundary.';
COMMENT ON CONSTRAINT signup_confirmation_jobs_pkey ON private.signup_confirmation_jobs IS 'Identifies one job.';
COMMENT ON CONSTRAINT signup_confirmation_jobs_auth_user_id_key ON private.signup_confirmation_jobs IS 'Allows at most one initial confirmation job per account.';
COMMENT ON CONSTRAINT signup_confirmation_jobs_auth_user_id_fkey ON private.signup_confirmation_jobs IS 'Deletes private work and link material with the Auth account.';
COMMENT ON CONSTRAINT signup_confirmation_jobs_status_check ON private.signup_confirmation_jobs IS 'Restricts the lifecycle to supported states.';
COMMENT ON CONSTRAINT signup_confirmation_jobs_attempts_check ON private.signup_confirmation_jobs IS 'Bounds claimed executions to five.';
COMMENT ON CONSTRAINT signup_confirmation_claim ON private.signup_confirmation_jobs IS 'Requires both ownership fields exactly while processing.';
COMMENT ON CONSTRAINT signup_confirmation_message ON private.signup_confirmation_jobs IS 'Keeps native link material and frozen content together.';
COMMENT ON CONSTRAINT signup_confirmation_acceptance ON private.signup_confirmation_jobs IS 'Requires a nonempty provider identifier before marking acceptance.';
COMMENT ON INDEX private.signup_confirmation_jobs_pkey IS 'Supports job lookup and finalization.';
COMMENT ON INDEX private.signup_confirmation_jobs_auth_user_id_key IS 'Finds the initial confirmation for one account.';
COMMENT ON INDEX private.signup_confirmation_jobs_due_idx IS 'Finds due pending work without scanning completed jobs.';
COMMENT ON INDEX private.signup_confirmation_jobs_lease_idx IS 'Finds expired processing leases.';
COMMENT ON POLICY signup_confirmation_jobs_admin ON private.signup_confirmation_jobs IS 'Direct maintenance is limited to postgres; application workers use service-only functions.';
COMMENT ON TRIGGER capture_signup_confirmation_failure ON private.signup_confirmation_jobs IS 'Registers terminal delivery failures with the existing administrative central.';
COMMENT ON FUNCTION private.capture_monitor_source_error() IS 'Captures existing failures; queued signup email attempts use their own job case instead of one central case per provider retry.';
COMMENT ON FUNCTION private.monitor_active_signals() IS 'Reads existing monitoring signals plus failed or overdue initial confirmation jobs, without treating unconfirmed accounts themselves as failed email sends.';
COMMENT ON FUNCTION private.cleanup_logs_and_rate_limits() IS 'Preserves established retention policies and also removes terminal signup confirmation jobs after thirty days.';

COMMENT ON INDEX private.signup_confirmation_jobs_active_idx IS 'Restricts account reconciliation to active or failed work instead of scanning completed history.';
COMMENT ON INDEX private.signup_confirmation_jobs_retention_idx IS 'Supports bounded daily deletion of terminal jobs by finished_at.';
