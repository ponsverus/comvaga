-- This activation runs only after the new SQL contracts and all dependent Edges are deployed.
-- New child schedules and policies inherit parent configuration, so P2 stays dormant.
INSERT INTO private.billing_reconciliation_jobs(business_id)
 SELECT bs.business_id FROM public.business_subscriptions bs WHERE bs.provider='asaas'
 AND (bs.provider_subscription_id IS NOT NULL OR bs.billing_action_request_id IS NOT NULL OR bs.reactivation_request_id IS NOT NULL)
 ON CONFLICT(business_id) DO NOTHING;
INSERT INTO private.billing_reconciliation_jobs(business_id)
 SELECT DISTINCT c.business_id FROM public.billing_checkout_sessions c WHERE c.action='upgrade_proration'
 AND c.upgrade_applied_at IS NULL AND c.provider_checkout_id IS NOT NULL AND c.status IN ('active','unknown','paid','expired')
 ON CONFLICT(business_id) DO NOTHING;
DO $$
DECLARE enabled boolean; supervised boolean; j bigint; name text; parent text; label text; command text;
BEGIN
 FOR name,parent,label,command IN SELECT * FROM (VALUES
 ('continue-billing-reconciliation','process-billing-events','Continuidade da checagem de assinaturas',
  'SET statement_timeout=''15s'';SELECT private.resume_due_billing_reconciliation();'),
 ('continue-database-tasks','appointments','Continuidade dos lotes SQL',
  'SET statement_timeout=''25s'';SELECT private.continue_database_tasks();'),
 ('continue-monitor-delivery','monitor-protections','Continuidade dos emails da central',
  'SET statement_timeout=''15s'';SELECT private.request_monitor_delivery();')
 ) AS work(n,p,l,c) LOOP
  SELECT coalesce(bool_or(active),false) INTO enabled FROM cron.job WHERE jobname=parent;
  -- SQL continuation serves both independent parents; either enabled family may need work.
  IF name='continue-database-tasks' THEN
   SELECT coalesce(bool_or(active),false) INTO enabled FROM cron.job WHERE jobname IN ('appointments','delete');
  END IF;
  SELECT coalesce(bool_or(monitoring_enabled),false) INTO supervised FROM private.routine_monitor_policies WHERE routine_name=parent;
  j:=cron.schedule(name,'* * * * *',command);
  PERFORM cron.alter_job(j,active=>enabled);
  INSERT INTO private.routine_monitor_policies(routine_name,display_name,monitoring_enabled,failure_threshold,max_success_age,max_run_age)
  VALUES(name,label,enabled AND supervised,2,interval '10 minutes',interval '2 minutes')
  ON CONFLICT(routine_name) DO UPDATE SET display_name=excluded.display_name,monitoring_enabled=excluded.monitoring_enabled,
   failure_threshold=excluded.failure_threshold,max_success_age=excluded.max_success_age,max_run_age=excluded.max_run_age;
 END LOOP;
 -- pg_cron owns its catalog; use its supported SECURITY DEFINER API.
 -- Existing job IDs, schedules and deliberate active flags are preserved.
 FOR name,command IN SELECT * FROM (VALUES
 ('appointments','SET statement_timeout=''25s'';SELECT public.run_cron_auto_complete_and_reminders();'),
 ('delete','SET statement_timeout=''25s'';SELECT private.cleanup_logs_and_rate_limits();'),
 ('expire-stale-billing-checkout-sessions','SET statement_timeout=''15s'';SELECT public.fn_cron_expire_stale_billing_checkout_sessions();'),
 ('notification-deliveries','SET statement_timeout=''20s'';SELECT public.send_appointment_reminders();SELECT private.dispatch_notification_recovery(20);'),
 ('process-billing-events','SET statement_timeout=''15s'';SELECT private.dispatch_billing_worker(''hourly_cron'',''{"limit":20,"run_reconciliation":true}''::jsonb,120000,NULL);'),
 ('process-storage-delete-queue','SET statement_timeout=''15s'';SELECT public.fn_cron_process_storage_delete() WHERE EXISTS(SELECT 1 FROM public.storage_delete_queue WHERE (status IN (''pending'',''uncertain'') AND next_attempt_at<=clock_timestamp()) OR (status=''processing'' AND lease_until<=clock_timestamp())) OR EXISTS(SELECT 1 FROM private.media_publication_intents WHERE status IN (''uploading'',''abandoned'') AND next_check_at<=clock_timestamp()) OR EXISTS(SELECT 1 FROM private.media_publication_intents WHERE status IN (''published'',''cleanup_queued'',''discarded'') AND finished_at<clock_timestamp()-interval ''30 days'');')
 ) AS commands(n,c) LOOP
  SELECT jobid INTO j FROM cron.job WHERE jobname=name;
  IF FOUND THEN PERFORM cron.alter_job(job_id=>j,command=>command); END IF;
 END LOOP;
END $$;
