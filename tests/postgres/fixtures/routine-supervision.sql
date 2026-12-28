-- Extends the existing isolated monitor/Storage fixture; HTTP remains a local recorder.
ALTER TABLE cron.job ADD COLUMN schedule text;
CREATE TABLE cron.job_run_details(jobid bigint NOT NULL,runid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 status text NOT NULL,start_time timestamptz,end_time timestamptz,return_message text);
INSERT INTO cron.job(jobid,jobname,active,command,schedule) VALUES
 (2,'appointments',true,'SELECT 1','*/15 * * * *'),
 (3,'delete',true,'SELECT 1','10 6 * * *'),
 (4,'cleanup-cron-run-history',true,'SELECT 1','20 6 * * *'),
 (5,'expire-stale-billing-checkout-sessions',true,'SELECT 1','*/15 * * * *'),
 (6,'monitor-protections',true,'SELECT 1','*/30 * * * *'),
 (7,'notification-deliveries',true,'SELECT 1','* * * * *'),
 (8,'process-billing-events',true,'SELECT 1','0 * * * *'),
 (9,'signup-confirmations',true,'SELECT 1','* * * * *'),
 (10,'suspend-subscriptions-after-two-overdue-charges',true,'SELECT 1','5 7 * * *');
