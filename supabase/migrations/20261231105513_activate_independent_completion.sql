DO $$
DECLARE j bigint; enabled boolean; supervised boolean; name text; parent text; label text; schedule text; command text;
BEGIN
 SELECT jobid INTO j FROM cron.job WHERE jobname='appointments';
 IF FOUND THEN PERFORM cron.alter_job(job_id=>j,command=>'SET statement_timeout=''25s'';SELECT private.run_database_task_slice(''appointments'',true);'); END IF;
 FOR name,parent,label,schedule,command IN SELECT * FROM (VALUES
  ('continue-appointment-completion','appointments','Continuidade do encerramento dos atendimentos','* * * * *',
   'SET statement_timeout=''25s'';SELECT private.continue_appointment_completion();'),
  ('reconcile-notification-logs','appointments','Conferencia dos registros de emails','*/15 * * * *',
   'SET statement_timeout=''15s'';SELECT public.fn_reconcile_notification_logs();')
 ) AS work(n,p,l,s,c) LOOP
  SELECT coalesce(bool_or(active),false) INTO enabled FROM cron.job WHERE jobname=parent;
  SELECT coalesce(bool_or(monitoring_enabled),false) INTO supervised FROM private.routine_monitor_policies WHERE routine_name=parent;
  j:=cron.schedule(name,schedule,command);PERFORM cron.alter_job(job_id=>j,active=>enabled);
  INSERT INTO private.routine_monitor_policies(routine_name,display_name,monitoring_enabled,failure_threshold,max_success_age,max_run_age)
  VALUES(name,label,enabled AND supervised,2,CASE WHEN name='reconcile-notification-logs' THEN interval '45 minutes' ELSE interval '10 minutes' END,interval '2 minutes')
  ON CONFLICT(routine_name) DO UPDATE SET display_name=excluded.display_name;
 END LOOP;
 SELECT coalesce(bool_or(active),false) INTO enabled FROM cron.job WHERE jobname='delete';
 SELECT jobid INTO j FROM cron.job WHERE jobname='continue-database-tasks';
 IF FOUND THEN PERFORM cron.alter_job(job_id=>j,active=>enabled); END IF;
 UPDATE private.routine_monitor_policies SET display_name='Continuidade dos lotes de limpeza',
  monitoring_enabled=enabled AND coalesce((SELECT monitoring_enabled FROM private.routine_monitor_policies WHERE routine_name='delete'),false)
 WHERE routine_name='continue-database-tasks';
 UPDATE private.routine_monitor_policies SET display_name='Encerramento automático dos atendimentos' WHERE routine_name='appointments';
END $$;
-- The obsolete mixed wrapper has no remaining caller. RESTRICT catches unexpected dependencies.
DROP FUNCTION public.run_cron_auto_complete_and_reminders();
