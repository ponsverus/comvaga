-- Publish the worker, Auth hook, central formatter and signup Edge before this activation.
DO $configuration$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM vault.secrets WHERE name='SIGNUP_CONFIRMATION_WORKER_SECRET') THEN
  PERFORM vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
   'SIGNUP_CONFIRMATION_WORKER_SECRET','Dedicated internal credential for initial signup confirmation processing.');
 END IF;
 IF NOT EXISTS(SELECT 1 FROM vault.secrets WHERE name='SIGNUP_CONFIRMATION_OTP_EXPIRY_SECONDS') THEN
  PERFORM vault.create_secret('600','SIGNUP_CONFIRMATION_OTP_EXPIRY_SECONDS',
   'Native Auth Email OTP Expiration in seconds; confirmed by the project owner as 600. Keep aligned with Auth settings.');
 ELSIF (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='SIGNUP_CONFIRMATION_OTP_EXPIRY_SECONDS')<>'600' THEN
  RAISE EXCEPTION 'signup_otp_lifetime_mismatch';
 END IF;
END;
$configuration$;
SELECT cron.schedule('signup-confirmations','* * * * *','SELECT private.dispatch_signup_confirmation_jobs();');
