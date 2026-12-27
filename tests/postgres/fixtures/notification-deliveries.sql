-- Isolated minimal fixture for the notification subsystem; net.http_post is a local recorder.
-- Baseline sender/reconciliation definitions preserve upgrade compatibility expectations.
CREATE SCHEMA private;CREATE SCHEMA auth;CREATE SCHEMA vault;CREATE SCHEMA net;
CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$SELECT current_setting('request.jwt.claim.role',true)$$;
CREATE TABLE public.appointments(id uuid PRIMARY KEY,date date NOT NULL,start_time time NOT NULL,status text NOT NULL DEFAULT 'scheduled',reminder_sent boolean NOT NULL DEFAULT false);
CREATE TABLE public.notifications_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),appointment_id uuid NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,event text NOT NULL,status text NOT NULL DEFAULT 'pending',error_msg text,created_at timestamptz NOT NULL DEFAULT now(),sent_at timestamptz,request_id bigint,CONSTRAINT notifications_logs_status_check CHECK(status IN ('pending','sent','error')));
CREATE TABLE vault.decrypted_secrets(name text,decrypted_secret text);
INSERT INTO vault.decrypted_secrets VALUES('NOTIFY_FUNCTION_URL','https://fixture.invalid'),('WEBHOOK_SECRET','fixture');
CREATE TABLE net.requests(id bigserial PRIMARY KEY,url text,headers jsonb,body jsonb,timeout integer);
CREATE TABLE net._http_response(id bigint PRIMARY KEY,created timestamptz DEFAULT now(),timed_out boolean DEFAULT false,error_msg text,status_code int,content text);
CREATE FUNCTION net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) RETURNS bigint LANGUAGE plpgsql AS $$DECLARE n bigint;BEGIN INSERT INTO net.requests(url,headers,body,timeout) VALUES(url,headers,body,timeout_milliseconds) RETURNING id INTO n;RETURN n;END;$$;
CREATE TABLE private.monitor_occurrences(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),case_key text UNIQUE NOT NULL,rule_code text NOT NULL,business_id uuid,evidence jsonb NOT NULL DEFAULT '{}',status text DEFAULT 'open',email_status text DEFAULT 'pending',email_idempotency_key uuid DEFAULT gen_random_uuid(),email_last_attempt_at timestamptz,email_accepted_at timestamptz,email_last_error text,email_provider_id text,email_claim_token uuid,last_seen_at timestamptz DEFAULT now());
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
        and v_row->>'status' in ('provider_error', 'internal_error') then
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
$function$;
REVOKE ALL ON FUNCTION private.capture_monitor_source_error() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.enqueue_notification(p_appointment_id uuid, p_event text, p_record jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _url text;
  _secret text;
  _log_id uuid;
  _request_id bigint;
  _payload jsonb;
begin
  select decrypted_secret into _url
  from vault.decrypted_secrets
  where name = 'NOTIFY_FUNCTION_URL'
  limit 1;

  if _url is null or _url = '' then
    return null;
  end if;

  select decrypted_secret into _secret
  from vault.decrypted_secrets
  where name = 'WEBHOOK_SECRET'
  limit 1;

  insert into public.notifications_logs (appointment_id, event, status)
  values (p_appointment_id, p_event, 'pending')
  returning id into _log_id;

  _payload := jsonb_build_object(
    'record', coalesce(p_record, jsonb_build_object('id', p_appointment_id)),
    'log_id', _log_id,
    'event', p_event
  );

  select net.http_post(
    url := _url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', coalesce(_secret, '')
    ),
    body := _payload,
    timeout_milliseconds := 10000
  ) into _request_id;

  update public.notifications_logs
  set request_id = _request_id
  where id = _log_id;

  return _log_id;
exception
  when others then
    if _log_id is not null then
      update public.notifications_logs
      set status = 'error',
          error_msg = left('enqueue_failed: ' || sqlerrm, 1000)
      where id = _log_id;
      return _log_id;
    end if;
    raise;
end;
$function$;
REVOKE ALL ON FUNCTION private.enqueue_notification(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.fn_reconcile_notification_logs()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '10s'
AS $function$
begin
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
    where nl.status = 'pending'
       or (
         nl.status = 'sent'
         and nl.event = 'reminder_30min'
         and exists (
           select 1 from public.appointments a
           where a.id = nl.appointment_id and a.reminder_sent = false
         )
       )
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
    and nl.request_id is null
    and nl.created_at < now() - interval '6 hours';
end;
$function$;
REVOKE ALL ON FUNCTION public.fn_reconcile_notification_logs() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_reconcile_notification_logs() TO service_role;

CREATE OR REPLACE FUNCTION public.send_appointment_reminders()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '10s'
AS $function$
declare
  _ag record;
  _inicio timestamp := (now() at time zone 'America/Sao_Paulo') + interval '15 minutes';
  _fim timestamp := (now() at time zone 'America/Sao_Paulo') + interval '35 minutes';
begin
  for _ag in
    select a.id
    from public.appointments a
    where a.status = 'scheduled'
      and a.reminder_sent = false
      and a.date between _inicio::date and _fim::date
      and (
        a.date > _inicio::date
        or a.start_time >= _inicio::time
      )
      and (
        a.date < _fim::date
        or a.start_time <= _fim::time
      )
      and not exists (
        select 1
        from public.notifications_logs nl
        where nl.appointment_id = a.id
          and nl.event = 'reminder_30min'
          and nl.status in ('pending', 'sent')
      )
  loop
    perform private.enqueue_notification(
      _ag.id,
      'reminder_30min',
      jsonb_build_object('id', _ag.id, 'status', 'reminder_30min')
    );
  end loop;
end;
$function$;
REVOKE ALL ON FUNCTION public.send_appointment_reminders() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.send_appointment_reminders() TO service_role;

CREATE TRIGGER capture_monitor_notification_error AFTER INSERT OR UPDATE OF status ON public.notifications_logs FOR EACH ROW EXECUTE FUNCTION private.capture_monitor_source_error();
