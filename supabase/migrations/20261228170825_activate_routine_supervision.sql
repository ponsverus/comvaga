-- Publish the central formatter before enabling new signals.
INSERT INTO private.routine_monitor_policies(routine_name,display_name,monitoring_enabled,failure_threshold,max_success_age,max_run_age)
SELECT v.name,v.label,coalesce(j.active,false),v.failures,v.max_age,interval '2 minutes'
FROM (VALUES
 ('appointments','Rotina de agendamentos',2,interval '45 minutes'),
 ('delete','Limpeza de registros antigos',1,interval '26 hours'),
 ('cleanup-cron-run-history','Limpeza do histórico do cron',1,interval '26 hours'),
 ('expire-stale-billing-checkout-sessions','Conferência de checkouts vencidos',2,interval '45 minutes'),
 ('monitor-protections','Fiscal da central',2,interval '90 minutes'),
 ('notification-deliveries','Agendador de e-mails de agendamento',3,interval '10 minutes'),
 ('process-billing-events','Agendador do processamento financeiro',2,interval '150 minutes'),
 ('process-storage-delete-queue','Agendador da limpeza de arquivos',2,interval '45 minutes'),
 ('signup-confirmations','Agendador de e-mails de cadastro',3,interval '10 minutes'),
 ('suspend-subscriptions-after-two-overdue-charges','Agendador de bloqueio por dois débitos',1,interval '26 hours')
) AS v(name,label,failures,max_age)
LEFT JOIN cron.job j ON j.jobname=v.name;

CREATE OR REPLACE FUNCTION private.scan_monitor_occurrences()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_changed integer;
  v_routine_changed integer;
  v_url text;
  v_secret text;
begin
  v_routine_changed:=private.refresh_routine_monitoring();
  perform private.refresh_storage_delete_queue();
  perform private.refresh_billing_worker_runs();
  perform private.refresh_asaas_quota_monitoring();
  insert into private.monitor_occurrences (case_key, rule_code, business_id, evidence)
  select case_key, rule_code, business_id, evidence
  from (
    select * from private.monitor_active_signals()
    union all
    select * from private.billing_worker_monitor_signals()
  ) as signals
  on conflict (case_key) do update
    set rule_code = excluded.rule_code,
        evidence = excluded.evidence,
        last_seen_at = now(),
        email_status = 'pending',
        email_idempotency_key = gen_random_uuid(),
        email_last_attempt_at = null,
        email_accepted_at = null,
        email_last_error = null,
        email_provider_id = null,
        email_claim_token = null
  where private.monitor_occurrences.status = 'open'
    and excluded.rule_code in ('cancel_db_sync_failed', 'reactivation_failed')
    and private.monitor_occurrences.rule_code <> excluded.rule_code
    and private.monitor_occurrences.rule_code not in ('cancel_db_sync_failed', 'reactivation_failed');
  get diagnostics v_changed = row_count;

  if exists (
    select 1 from private.monitor_occurrences m
    where m.status = 'open'
      and (m.email_status = 'pending'
        or (m.email_status = 'sending'
          and m.email_last_attempt_at < now() - interval '10 minutes'))
  ) then
    select decrypted_secret into v_url
    from vault.decrypted_secrets where name = 'SUPABASE_PROJECT_URL';
    select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'BILLING_WORKER_SECRET';
    if nullif(v_url, '') is null or nullif(v_secret, '') is null then
      raise exception 'monitor_dispatch_configuration_missing';
    end if;
    perform net.http_post(
      url := rtrim(v_url, '/') || '/functions/v1/monitor-protections',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-billing-worker-secret', v_secret
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  end if;
  return v_changed+v_routine_changed;
end;
$function$
;
COMMENT ON FUNCTION private.scan_monitor_occurrences() IS 'Uses the existing thirty-minute fiscal to supervise configured cron SQL execution health, refresh domain signals and dispatch existing central alerts. SQL dispatch success never proves external work completion. No new scheduler is installed.';
