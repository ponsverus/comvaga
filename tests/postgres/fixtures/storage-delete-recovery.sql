-- This extends the existing isolated monitor fixture; no real Storage or HTTP is used.
CREATE SCHEMA storage; CREATE SCHEMA cron;
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text,version text,UNIQUE(bucket_id,name));
CREATE TABLE public.businesses(id uuid PRIMARY KEY,logo_path text,owner_id uuid);
CREATE TABLE public.clients(id uuid PRIMARY KEY,user_id uuid,avatar_path text);
CREATE TABLE public.galleries(id uuid PRIMARY KEY,business_id uuid,path text);
CREATE TABLE private.signup_confirmation_jobs(id uuid PRIMARY KEY,status text,finished_at timestamptz,next_attempt_at timestamptz,lease_until timestamptz,updated_at timestamptz,attempts integer,last_error text);
ALTER TABLE public.notifications_logs ADD COLUMN recovery_enabled boolean DEFAULT false,
 ADD COLUMN retry_stopped_at timestamptz, ADD COLUMN dispatch_claim_token uuid,
 ADD COLUMN dispatch_next_attempt_at timestamptz, ADD COLUMN dispatch_lease_until timestamptz;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE FUNCTION private.refresh_billing_worker_runs() RETURNS void LANGUAGE sql AS $$SELECT$$;
CREATE FUNCTION private.refresh_asaas_quota_monitoring() RETURNS void LANGUAGE sql AS $$SELECT$$;
CREATE FUNCTION private.billing_worker_monitor_signals() RETURNS TABLE(case_key text,rule_code text,business_id uuid,evidence jsonb)
 LANGUAGE sql AS $$SELECT null::text,null::text,null::uuid,null::jsonb WHERE false$$;
CREATE TABLE cron.job(jobid bigint PRIMARY KEY,jobname text,command text,active boolean);
INSERT INTO cron.job VALUES(1,'process-storage-delete-queue','old command',false);
CREATE FUNCTION cron.alter_job(job_id bigint,command text) RETURNS void LANGUAGE sql AS $$UPDATE cron.job SET command=$2 WHERE jobid=$1$$;
INSERT INTO vault.decrypted_secrets VALUES('STORAGE_CRON_SECRET','fixture-storage'),('BILLING_WORKER_SECRET','fixture-billing');
GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
GRANT ALL ON public.storage_delete_queue TO service_role;
