-- Offset periodic work without changing frequency, job identity, commands, or activity.
-- Minute-level work and daily business/retention schedules keep their current timing.
DO $$
DECLARE job_id bigint; job_name text; target_schedule text;
BEGIN
 FOR job_name,target_schedule IN SELECT * FROM (VALUES
  ('reconcile-notification-logs','1,16,31,46 * * * *'),
  ('expire-stale-billing-checkout-sessions','2,17,32,47 * * * *'),
  ('process-storage-delete-queue','3,18,33,48 * * * *'),
  ('monitor-protections','4,34 * * * *'),
  ('process-billing-events','6 * * * *')
 ) AS schedules(name,expression) LOOP
  -- Unexpected missing/ambiguous configuration aborts the entire migration.
  SELECT j.jobid INTO STRICT job_id FROM cron.job j WHERE j.jobname=job_name;
  PERFORM cron.alter_job(job_id=>job_id,schedule=>target_schedule);
 END LOOP;
END $$;
