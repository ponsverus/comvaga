-- Disposable subsystem fixture. All HTTP requests go to a local recorder.
CREATE SCHEMA private; CREATE SCHEMA auth; CREATE SCHEMA vault; CREATE SCHEMA net;
DO $$BEGIN CREATE ROLE anon;EXCEPTION WHEN duplicate_object THEN NULL;END$$;
DO $$BEGIN CREATE ROLE authenticated;EXCEPTION WHEN duplicate_object THEN NULL;END$$;
DO $$BEGIN CREATE ROLE service_role;EXCEPTION WHEN duplicate_object THEN NULL;END$$;
CREATE TYPE public.app_user_type AS ENUM ('client','professional');
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$SELECT current_setting('request.jwt.claim.role',true)$$;
CREATE TABLE auth.users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),email text,
 raw_user_meta_data jsonb DEFAULT '{}',raw_app_meta_data jsonb DEFAULT '{}',
 email_confirmed_at timestamptz,deleted_at timestamptz,confirmation_token text,confirmation_sent_at timestamptz);
CREATE TABLE vault.decrypted_secrets(name text PRIMARY KEY,decrypted_secret text);
INSERT INTO vault.decrypted_secrets VALUES
 ('SIGNUP_CONFIRMATION_WORKER_SECRET','fixture-worker'),('SIGNUP_CONFIRMATION_OTP_EXPIRY_SECONDS','600'),
 ('SUPABASE_PROJECT_URL','https://fixture.invalid');
CREATE TABLE net.requests(id bigserial PRIMARY KEY,url text,headers jsonb,body jsonb,timeout integer);
CREATE FUNCTION net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
RETURNS bigint LANGUAGE plpgsql AS $$DECLARE n bigint;BEGIN
 INSERT INTO net.requests(url,headers,body,timeout) VALUES(url,headers,body,timeout_milliseconds)
 RETURNING id INTO n;RETURN n;END;$$;
CREATE OR REPLACE FUNCTION private.claim_signup_username(p_username text, p_email text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_username text:=lower(regexp_replace(btrim(coalesce(p_username,'')),'^@',''));
BEGIN
 IF v_username='' THEN RETURN null; END IF;
 IF NOT private.is_valid_username(v_username) THEN RAISE EXCEPTION 'username_invalid'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('username:'||v_username,0));
 IF EXISTS(SELECT 1 FROM public.users WHERE username=v_username)
 OR EXISTS(SELECT 1 FROM private.username_holds WHERE username=v_username AND hold_until>now() AND (email_key IS NULL OR email_key IS DISTINCT FROM md5(lower(btrim(p_email))))) THEN RAISE EXCEPTION 'username_taken'; END IF;
 DELETE FROM private.username_holds WHERE username=v_username;
 RETURN v_username;
END;
$function$
;
CREATE OR REPLACE FUNCTION private.is_valid_username(p_value text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 SELECT p_value IS NOT NULL AND p_value ~ '^[a-z0-9_][a-z0-9._]{1,28}[a-z0-9_]$'
 AND strpos(p_value, '..') = 0
 AND p_value <> ALL(ARRAY['admin','administrator','administrador','suporte','support','comvaga','login','signup','cadastro','api','www','root','system']);
$function$
;
CREATE TABLE private.billing_worker_runs (
id uuid DEFAULT gen_random_uuid() NOT NULL,
source text NOT NULL,
billing_event_id uuid,
net_request_id bigint NOT NULL,
request_timeout_ms integer NOT NULL,
dispatched_at timestamp with time zone DEFAULT now() NOT NULL,
http_status_code integer,
http_timed_out boolean,
http_error text,
http_checked_at timestamp with time zone,
worker_completed_at timestamp with time zone,
worker_summary jsonb
);
CREATE TABLE private.gallery_upload_slots (
id uuid NOT NULL,
business_id uuid NOT NULL,
quota_date date NOT NULL,
expires_at timestamp with time zone
);
CREATE TABLE private.monitor_occurrences (
id uuid DEFAULT gen_random_uuid() NOT NULL,
case_key text NOT NULL,
rule_code text NOT NULL,
business_id uuid,
status text DEFAULT 'open'::text NOT NULL,
opened_at timestamp with time zone DEFAULT now() NOT NULL,
last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
resolved_at timestamp with time zone,
evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
email_status text DEFAULT 'pending'::text NOT NULL,
email_last_attempt_at timestamp with time zone,
email_accepted_at timestamp with time zone,
email_last_error text,
email_provider_id text,
email_claim_token uuid,
email_idempotency_key uuid DEFAULT gen_random_uuid() NOT NULL,
resolution_source text,
resolution_outcome text,
resolution_note text
);
CREATE TABLE private.partner_request_controls (
business_id uuid NOT NULL,
user_id uuid NOT NULL,
last_requested_at timestamp with time zone,
last_declined_at timestamp with time zone,
updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE private.rate_limits (
action text NOT NULL,
actor_key text NOT NULL,
window_start timestamp with time zone NOT NULL,
attempts integer DEFAULT 0 NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE private.username_holds (
username text NOT NULL,
owner_id uuid,
email_key text,
hold_until timestamp with time zone NOT NULL
);
CREATE TABLE public.auth_email_logs (
id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
request_id uuid NOT NULL,
auth_user_id uuid,
action_type text NOT NULL,
status text NOT NULL,
provider text DEFAULT 'onesignal'::text NOT NULL,
provider_message_id text,
http_status integer,
error_code text,
error_message text,
email_hash text,
masked_email text,
metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE public.billing_events (
id uuid DEFAULT gen_random_uuid() NOT NULL,
business_id uuid,
subscription_id uuid,
provider text NOT NULL,
provider_event_id text,
event_type text NOT NULL,
provider_customer_id text,
provider_subscription_id text,
provider_status text,
payload jsonb DEFAULT '{}'::jsonb NOT NULL,
received_at timestamp with time zone DEFAULT now() NOT NULL,
processed_at timestamp with time zone,
processing_error text,
created_at timestamp with time zone DEFAULT now() NOT NULL,
checkout_session_id uuid,
event_origin text DEFAULT 'internal'::text NOT NULL,
processing_status text,
attempt_count integer DEFAULT 0 NOT NULL,
next_attempt_at timestamp with time zone,
locked_at timestamp with time zone,
locked_by text,
processing_note text,
processing_started_at timestamp with time zone
);
CREATE TABLE public.business_subscriptions (
id uuid DEFAULT gen_random_uuid() NOT NULL,
business_id uuid NOT NULL,
plan_code text NOT NULL,
status text DEFAULT 'trialing'::text NOT NULL,
payment_method_status text DEFAULT 'missing'::text NOT NULL,
trial_started_at timestamp with time zone DEFAULT now() NOT NULL,
trial_ends_at timestamp with time zone NOT NULL,
billing_blocked_at timestamp with time zone NOT NULL,
selected_at timestamp with time zone DEFAULT now() NOT NULL,
payment_method_added_at timestamp with time zone,
provider text,
provider_customer_id text,
provider_subscription_id text,
provider_status text,
provider_current_period_end timestamp with time zone,
metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
billing_unblocked_at timestamp with time zone,
current_period_start timestamp with time zone,
current_period_end timestamp with time zone,
cancel_at timestamp with time zone,
canceled_at timestamp with time zone,
pending_plan_code text,
pending_plan_effective_at timestamp with time zone,
pending_plan_requested_at timestamp with time zone,
pending_plan_change_type text,
current_period_price_cents integer,
provider_sync_status text DEFAULT 'synced'::text NOT NULL,
provider_sync_operation text,
provider_sync_target_plan_code text,
provider_sync_target_plan_name text,
provider_sync_target_price_cents integer,
provider_sync_provider_subscription_id text,
provider_sync_attempts integer DEFAULT 0 NOT NULL,
provider_sync_next_attempt_at timestamp with time zone,
provider_sync_last_error text,
provider_sync_requested_at timestamp with time zone,
provider_sync_synced_at timestamp with time zone,
provider_sync_locked_at timestamp with time zone,
provider_sync_locked_by text,
provider_status_source text,
provider_status_confirmed_at timestamp with time zone,
provider_status_revision bigint DEFAULT 0 NOT NULL,
reactivation_request_id uuid,
reactivation_requested_at timestamp with time zone,
reactivation_next_due_date date,
billing_action_kind text,
billing_action_request_id uuid,
billing_action_started_at timestamp with time zone,
billing_action_target_plan_code text,
reactivation_pending_returns integer DEFAULT 0 NOT NULL,
reactivation_last_checked_at timestamp with time zone,
cancel_pending_returns integer DEFAULT 0 NOT NULL,
cancel_last_checked_at timestamp with time zone,
reactivation_verification_failures integer DEFAULT 0 NOT NULL,
reactivation_verification_last_error text,
reactivation_verification_failure_kind text,
cancel_verification_failures integer DEFAULT 0 NOT NULL,
cancel_verification_last_error text,
cancel_verification_failure_kind text,
custom_max_professionals integer
);
CREATE TABLE public.notifications_logs (
id uuid DEFAULT gen_random_uuid() NOT NULL,
appointment_id uuid NOT NULL,
event text NOT NULL,
status text DEFAULT 'pending'::text NOT NULL,
error_msg text,
created_at timestamp with time zone DEFAULT now() NOT NULL,
sent_at timestamp with time zone,
request_id bigint,
dedupe_key text,
scheduled_date date,
scheduled_start_time time without time zone
);
CREATE TABLE public.storage_delete_queue (
id uuid DEFAULT gen_random_uuid() NOT NULL,
bucket text NOT NULL,
path text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.users (
id uuid NOT NULL,
name text NOT NULL,
type app_user_type DEFAULT 'client'::app_user_type NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
onboarding_status text DEFAULT 'pending'::text NOT NULL,
professional_onboarding_flow text,
professional_role text,
username text
);
ALTER TABLE private.billing_worker_runs ADD CONSTRAINT billing_worker_runs_http_status_code_check CHECK (((http_status_code IS NULL) OR ((http_status_code >= 100) AND (http_status_code <= 599))));
ALTER TABLE private.billing_worker_runs ADD CONSTRAINT billing_worker_runs_net_request_id_key UNIQUE (net_request_id);
ALTER TABLE private.billing_worker_runs ADD CONSTRAINT billing_worker_runs_pkey PRIMARY KEY (id);
ALTER TABLE private.billing_worker_runs ADD CONSTRAINT billing_worker_runs_request_timeout_ms_check CHECK (((request_timeout_ms >= 1000) AND (request_timeout_ms <= 120000)));
ALTER TABLE private.billing_worker_runs ADD CONSTRAINT billing_worker_runs_source_check CHECK ((source = ANY (ARRAY['hourly_cron'::text, 'webhook_trigger'::text, 'daily_overdue_cron'::text])));
ALTER TABLE private.gallery_upload_slots ADD CONSTRAINT gallery_upload_slots_pkey PRIMARY KEY (id);
ALTER TABLE private.monitor_occurrences ADD CONSTRAINT monitor_occurrences_case_key_key UNIQUE (case_key);
ALTER TABLE private.monitor_occurrences ADD CONSTRAINT monitor_occurrences_email_idempotency_key_unique UNIQUE (email_idempotency_key);
ALTER TABLE private.monitor_occurrences ADD CONSTRAINT monitor_occurrences_email_status_check CHECK ((email_status = ANY (ARRAY['pending'::text, 'sending'::text, 'accepted'::text])));
ALTER TABLE private.monitor_occurrences ADD CONSTRAINT monitor_occurrences_pkey PRIMARY KEY (id);
ALTER TABLE private.monitor_occurrences ADD CONSTRAINT monitor_occurrences_resolution_check CHECK ((((status = 'open'::text) AND (resolved_at IS NULL)) OR ((status = 'resolved'::text) AND (resolved_at IS NOT NULL))));
ALTER TABLE private.monitor_occurrences ADD CONSTRAINT monitor_occurrences_resolution_details_check CHECK ((((status = 'open'::text) AND (resolution_source IS NULL) AND (resolution_outcome IS NULL) AND (resolution_note IS NULL)) OR ((status = 'resolved'::text) AND (resolution_source = ANY (ARRAY['automatic'::text, 'manual'::text])) AND (NULLIF(btrim(resolution_outcome), ''::text) IS NOT NULL) AND ((resolution_source = 'automatic'::text) OR (NULLIF(btrim(resolution_note), ''::text) IS NOT NULL)))));
ALTER TABLE private.monitor_occurrences ADD CONSTRAINT monitor_occurrences_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text])));
ALTER TABLE private.partner_request_controls ADD CONSTRAINT partner_request_controls_pkey PRIMARY KEY (business_id, user_id);
ALTER TABLE private.partner_request_controls ADD CONSTRAINT partner_request_controls_timestamp_check CHECK (((last_requested_at IS NOT NULL) OR (last_declined_at IS NOT NULL)));
ALTER TABLE private.rate_limits ADD CONSTRAINT rate_limits_pkey PRIMARY KEY (action, actor_key, window_start);
ALTER TABLE private.username_holds ADD CONSTRAINT username_holds_pkey PRIMARY KEY (username);
ALTER TABLE public.auth_email_logs ADD CONSTRAINT auth_email_logs_action_type_check CHECK ((length(TRIM(BOTH FROM action_type)) > 0));
ALTER TABLE public.auth_email_logs ADD CONSTRAINT auth_email_logs_email_hash_check CHECK (((email_hash IS NULL) OR (email_hash ~ '^[a-f0-9]{64}$'::text)));
ALTER TABLE public.auth_email_logs ADD CONSTRAINT auth_email_logs_http_status_check CHECK (((http_status IS NULL) OR ((http_status >= 100) AND (http_status <= 599))));
ALTER TABLE public.auth_email_logs ADD CONSTRAINT auth_email_logs_pkey PRIMARY KEY (id);
ALTER TABLE public.auth_email_logs ADD CONSTRAINT auth_email_logs_provider_check CHECK ((provider = 'onesignal'::text));
ALTER TABLE public.auth_email_logs ADD CONSTRAINT auth_email_logs_status_check CHECK ((status = ANY (ARRAY['received'::text, 'sent'::text, 'provider_error'::text, 'internal_error'::text])));
ALTER TABLE public.billing_events ADD CONSTRAINT billing_events_attempt_count_check CHECK ((attempt_count >= 0));
ALTER TABLE public.billing_events ADD CONSTRAINT billing_events_event_origin_check CHECK ((event_origin = ANY (ARRAY['webhook'::text, 'checkout'::text, 'internal'::text, 'reconciliation'::text])));
ALTER TABLE public.billing_events ADD CONSTRAINT billing_events_origin_processing_check CHECK ((((event_origin = ANY (ARRAY['webhook'::text, 'reconciliation'::text])) AND (processing_status IS NOT NULL)) OR ((event_origin = ANY (ARRAY['checkout'::text, 'internal'::text])) AND (processing_status IS NULL))));
ALTER TABLE public.billing_events ADD CONSTRAINT billing_events_pkey PRIMARY KEY (id);
ALTER TABLE public.billing_events ADD CONSTRAINT billing_events_processing_status_check CHECK (((processing_status IS NULL) OR (processing_status = ANY (ARRAY['pending'::text, 'processing'::text, 'retryable'::text, 'processed'::text, 'ignored'::text, 'dead_letter'::text]))));
ALTER TABLE public.billing_events ADD CONSTRAINT billing_events_provider_provider_event_id_key UNIQUE (provider, provider_event_id);
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_asaas_provider_evidence_check CHECK (((provider IS DISTINCT FROM 'asaas'::text) OR (provider_status IS NULL) OR ((provider_status_source IS NOT NULL) AND (provider_status_confirmed_at IS NOT NULL))));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_billing_action_coherent CHECK ((((billing_action_kind IS NULL) AND (billing_action_request_id IS NULL) AND (billing_action_started_at IS NULL) AND (billing_action_target_plan_code IS NULL)) OR ((billing_action_kind = 'cancel'::text) AND (billing_action_request_id IS NOT NULL) AND (billing_action_started_at IS NOT NULL) AND (billing_action_target_plan_code IS NULL)) OR ((billing_action_kind = 'zero_upgrade'::text) AND (billing_action_request_id IS NOT NULL) AND (billing_action_started_at IS NOT NULL) AND (billing_action_target_plan_code IS NOT NULL))));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_business_id_key UNIQUE (business_id);
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_cancel_verification_failure_kind_check CHECK ((cancel_verification_failure_kind = ANY (ARRAY['provider_unavailable'::text, 'local_reconciliation_failed'::text])));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_cancel_verification_failures_check CHECK (((cancel_verification_failures >= 0) AND (cancel_verification_failures <= 2)));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_current_period_price_cents_check CHECK (((current_period_price_cents IS NULL) OR (current_period_price_cents >= 0)));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_custom_max_professionals_check CHECK (((custom_max_professionals IS NULL) OR ((plan_code = 'premium'::text) AND (custom_max_professionals > 0))));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_payment_method_status_check CHECK ((payment_method_status = ANY (ARRAY['missing'::text, 'valid'::text, 'failed'::text, 'expired'::text])));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_pending_plan_change_type_check CHECK (((pending_plan_change_type IS NULL) OR (pending_plan_change_type = 'downgrade'::text)));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_pkey PRIMARY KEY (id);
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_provider_status_source_check CHECK (((provider_status_source IS NULL) OR (provider_status_source = ANY (ARRAY['asaas_api'::text, 'asaas_webhook_deleted'::text, 'asaas_delete'::text]))));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_provider_status_value_check CHECK (((provider IS DISTINCT FROM 'asaas'::text) OR (provider_status IS NULL) OR (provider_status = ANY (ARRAY['ACTIVE'::text, 'INACTIVE'::text, 'EXPIRED'::text, 'DELETED'::text]))));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_provider_sync_attempts_check CHECK ((provider_sync_attempts >= 0));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_provider_sync_operation_check CHECK (((provider_sync_operation IS NULL) OR (provider_sync_operation = ANY (ARRAY['apply_downgrade'::text, 'restore_current_plan_value'::text]))));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_provider_sync_status_check CHECK ((provider_sync_status = ANY (ARRAY['synced'::text, 'pending'::text, 'processing'::text, 'retryable'::text, 'failed'::text])));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_provider_sync_target_price_cents_check CHECK (((provider_sync_target_price_cents IS NULL) OR (provider_sync_target_price_cents >= 0)));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_reactivation_request_check CHECK ((((reactivation_request_id IS NULL) AND (reactivation_requested_at IS NULL) AND (reactivation_next_due_date IS NULL)) OR ((reactivation_request_id IS NOT NULL) AND (reactivation_requested_at IS NOT NULL) AND (reactivation_next_due_date IS NOT NULL))));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_reactivation_verification_failure__check CHECK ((reactivation_verification_failure_kind = ANY (ARRAY['provider_unavailable'::text, 'local_reconciliation_failed'::text])));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_reactivation_verification_failures_check CHECK (((reactivation_verification_failures >= 0) AND (reactivation_verification_failures <= 2)));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_status_check CHECK ((status = ANY (ARRAY['trialing'::text, 'active'::text, 'payment_grace'::text, 'past_due'::text, 'blocked'::text, 'canceled'::text])));
ALTER TABLE public.business_subscriptions ADD CONSTRAINT business_subscriptions_trial_order CHECK (((trial_started_at <= trial_ends_at) AND (trial_ends_at <= billing_blocked_at)));
ALTER TABLE public.notifications_logs ADD CONSTRAINT notifications_logs_pkey PRIMARY KEY (id);
ALTER TABLE public.notifications_logs ADD CONSTRAINT notifications_logs_schedule_pair_check CHECK (((scheduled_date IS NULL) = (scheduled_start_time IS NULL)));
ALTER TABLE public.notifications_logs ADD CONSTRAINT notifications_logs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'error'::text, 'skipped'::text])));
ALTER TABLE public.storage_delete_queue ADD CONSTRAINT storage_delete_queue_bucket_path_key UNIQUE (bucket, path);
ALTER TABLE public.storage_delete_queue ADD CONSTRAINT storage_delete_queue_pkey PRIMARY KEY (id);
ALTER TABLE public.users ADD CONSTRAINT users_name_max_length CHECK (((char_length(name) <= 80) AND (name ~ '\S'::text)));
ALTER TABLE public.users ADD CONSTRAINT users_onboarding_status_check CHECK ((onboarding_status = ANY (ARRAY['pending'::text, 'completed'::text])));
ALTER TABLE public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE public.users ADD CONSTRAINT users_professional_onboarding_flow_check CHECK (((professional_onboarding_flow IS NULL) OR (professional_onboarding_flow = 'owner'::text)));
ALTER TABLE public.users ADD CONSTRAINT users_professional_role_type_check CHECK ((((type = 'professional'::app_user_type) AND (professional_role IS NOT NULL) AND (professional_role = ANY (ARRAY['owner'::text, 'partner'::text]))) OR ((type <> 'professional'::app_user_type) AND (professional_role IS NULL))));
ALTER TABLE public.users ADD CONSTRAINT users_professional_role_value_check CHECK (((professional_role IS NULL) OR (professional_role = ANY (ARRAY['owner'::text, 'partner'::text]))));
ALTER TABLE public.users ADD CONSTRAINT users_username_format_check CHECK (((username IS NULL) OR private.is_valid_username(username)));

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_type public.app_user_type;
  v_onboarding_status text;
  v_onboarding_flow text;
  v_professional_role text;
  v_partner_signup boolean;
  v_name text;
  v_username text;
begin
  v_type := coalesce((new.raw_user_meta_data->>'type')::public.app_user_type, 'client');
  v_partner_signup := lower(trim(coalesce(new.raw_user_meta_data->>'partner_signup', ''))) in ('true', '1', 'yes', 'sim');
  v_onboarding_status := case
    when v_type = 'professional' and v_partner_signup then 'completed'
    when v_type = 'professional' then 'pending'
    else 'completed'
  end;
  v_onboarding_flow := case
    when v_type = 'professional' and v_partner_signup then null
    when v_type = 'professional' then 'owner'
    else null
  end;
  v_professional_role := case
    when v_type = 'professional' and v_partner_signup then 'partner'
    when v_type = 'professional' then 'owner'
    else null
  end;
  v_name := coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), 'Sem nome');

  v_username := private.claim_signup_username(new.raw_user_meta_data->>'signup_username',new.email);

  insert into public.users (id, name, type, onboarding_status, professional_onboarding_flow, professional_role, username)
  values (new.id, v_name, v_type, v_onboarding_status, v_onboarding_flow, v_professional_role, v_username)
  on conflict (id) do update
    set name = excluded.name,
        type = public.users.type,
        onboarding_status = public.users.onboarding_status,
        professional_onboarding_flow = public.users.professional_onboarding_flow,
        professional_role = public.users.professional_role,
        updated_at = now();

  return new;
end;
$function$
;
