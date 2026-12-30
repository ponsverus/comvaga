ALTER TABLE private.external_service_cooldowns DROP CONSTRAINT external_service_cooldowns_scope_check;
ALTER TABLE private.external_service_cooldowns ADD CONSTRAINT external_service_cooldowns_scope_check CHECK(scope IN ('asaas_subscription_sync','monitor_email','storage_delete','asaas_background'));
-- Durable progress belongs to the maintenance task; events retain their existing queue.
CREATE TABLE private.billing_reconciliation_jobs (
 business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
 phase smallint NOT NULL DEFAULT 0 CHECK(phase BETWEEN 0 AND 3),
 generation bigint NOT NULL DEFAULT 1,
 claimed_generation bigint,
 claim_token uuid,
 lease_until timestamptz,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 last_dispatched_at timestamptz,
 last_success_at timestamptz,
 consecutive_failures integer NOT NULL DEFAULT 0,
 last_error text,
 CHECK((claim_token IS NULL)=(lease_until IS NULL))
);
ALTER TABLE private.billing_reconciliation_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.billing_reconciliation_jobs FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE private.billing_reconciliation_jobs IS 'One fenced, resumable maintenance job per business. Progress is separate from the authoritative subscription and existing billing-event queue. Four phases reconcile checkouts, due downgrades, owner actions and provider state. Successful idle jobs become due after six hours; pending actions are revisited sooner.';
COMMENT ON COLUMN private.billing_reconciliation_jobs.phase IS 'Next phase: 0 paid upgrade checkouts, 1 due downgrade, 2 pending owner action, 3 provider subscription observation. Each successful checkpoint is a separate transaction; the same eligible pass keeps its FIFO position through its four phases.';
COMMENT ON COLUMN private.billing_reconciliation_jobs.generation IS 'Monotonic request version. A request received during a claim forces a fresh pass rather than being hidden by an older completion.';
COMMENT ON COLUMN private.billing_reconciliation_jobs.claimed_generation IS 'Request version observed by the current claim, compared during completion.';
COMMENT ON COLUMN private.billing_reconciliation_jobs.claim_token IS 'Random ownership token. Late releases or checkpoints cannot change a replacement claim.';
COMMENT ON COLUMN private.billing_reconciliation_jobs.lease_until IS 'Expiry of the two-minute ownership lease; interrupted jobs become reclaimable.';
COMMENT ON COLUMN private.billing_reconciliation_jobs.next_attempt_at IS 'Indexed eligibility time, including ordinary cadence and explicit provider cooldowns.';
COMMENT ON COLUMN private.billing_reconciliation_jobs.last_dispatched_at IS 'Transport dispatch reservation, preventing repeated minute-level dispatches while an earlier invocation is unconfirmed.';
COMMENT ON COLUMN private.billing_reconciliation_jobs.last_success_at IS 'Last completed four-phase pass, not merely a successful HTTP dispatch.';
COMMENT ON COLUMN private.billing_reconciliation_jobs.consecutive_failures IS 'Consecutive confirmed failures of the current phase. Budget yields and provider-requested waits do not increase it.';
COMMENT ON COLUMN private.billing_reconciliation_jobs.last_error IS 'Bounded diagnostic of the latest confirmed phase failure; never contains provider credentials.';
CREATE INDEX billing_reconciliation_due_idx ON private.billing_reconciliation_jobs(next_attempt_at,business_id);
COMMENT ON INDEX private.billing_reconciliation_due_idx IS 'Selects due maintenance jobs without scanning billing history.';

CREATE FUNCTION private.request_billing_reconciliation(p_business uuid) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 INSERT INTO private.billing_reconciliation_jobs AS j(business_id,next_attempt_at) VALUES(p_business,clock_timestamp()-interval '20 minutes')
 ON CONFLICT(business_id) DO UPDATE SET generation=j.generation+1,
 next_attempt_at=least(j.next_attempt_at,clock_timestamp()-interval '20 minutes');
$$;
REVOKE ALL ON FUNCTION private.request_billing_reconciliation(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.request_billing_reconciliation(uuid) IS 'Coalesces a substantive billing change into one maintenance job with a bounded twenty-minute scheduling advantage. Older overdue work still wins by age. A live claim and provider cooldowns remain authoritative.';
CREATE FUNCTION private.capture_billing_reconciliation_request() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='billing_checkout_sessions' THEN
  IF NEW.action='upgrade_proration' AND NEW.upgrade_applied_at IS NULL
    AND (TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
   PERFORM private.request_billing_reconciliation(NEW.business_id);
  END IF;
 ELSE
  IF NEW.provider='asaas' AND (TG_OP='INSERT'
    OR NEW.provider_subscription_id IS DISTINCT FROM OLD.provider_subscription_id
    OR NEW.billing_action_request_id IS DISTINCT FROM OLD.billing_action_request_id
    OR NEW.reactivation_request_id IS DISTINCT FROM OLD.reactivation_request_id
    OR NEW.pending_plan_code IS DISTINCT FROM OLD.pending_plan_code
    OR NEW.provider_sync_status IS DISTINCT FROM OLD.provider_sync_status) THEN
   PERFORM private.request_billing_reconciliation(NEW.business_id);
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.capture_billing_reconciliation_request() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.capture_billing_reconciliation_request() IS 'Requests maintenance for substantive billing changes. Provider observation timestamps alone never create a new pass.';
CREATE TRIGGER billing_reconciliation_subscription_request AFTER INSERT OR UPDATE OF provider_subscription_id,billing_action_request_id,reactivation_request_id,pending_plan_code,provider_sync_status ON public.business_subscriptions FOR EACH ROW EXECUTE FUNCTION private.capture_billing_reconciliation_request();
CREATE TRIGGER billing_reconciliation_checkout_request AFTER INSERT OR UPDATE OF status ON public.billing_checkout_sessions FOR EACH ROW EXECUTE FUNCTION private.capture_billing_reconciliation_request();
COMMENT ON TRIGGER billing_reconciliation_subscription_request ON public.business_subscriptions IS 'Queues business-scoped maintenance after relevant subscription changes, retaining the original transactional rules.';
COMMENT ON TRIGGER billing_reconciliation_checkout_request ON public.billing_checkout_sessions IS 'Queues paid-upgrade verification without running global sweeps for every webhook.';

CREATE FUNCTION public.claim_billing_reconciliation() RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='5s' AS $$
DECLARE j private.billing_reconciliation_jobs;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='process-billing-events' AND active) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM private.external_service_cooldowns WHERE scope='asaas_background' AND blocked_until>clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT * INTO j FROM private.billing_reconciliation_jobs WHERE next_attempt_at<=clock_timestamp()
  AND (claim_token IS NULL OR lease_until<=clock_timestamp())
  ORDER BY next_attempt_at,business_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE private.billing_reconciliation_jobs SET claim_token=gen_random_uuid(),claimed_generation=generation,
  lease_until=clock_timestamp()+interval '2 minutes' WHERE business_id=j.business_id RETURNING * INTO j;
 RETURN to_jsonb(j);
END $$;
REVOKE ALL ON FUNCTION public.claim_billing_reconciliation() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_billing_reconciliation() TO service_role;
COMMENT ON FUNCTION public.claim_billing_reconciliation() IS 'Claims one due business phase with SKIP LOCKED and a fresh ownership token. Disabled project schedules and provider cooldowns prevent claims.';

CREATE FUNCTION public.finish_billing_reconciliation_phase(p_business uuid,p_claim uuid,p_error text DEFAULT NULL,p_retry_after integer DEFAULT NULL) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='5s' AS $$
DECLARE j private.billing_reconciliation_jobs; pending boolean; due_at timestamptz;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 SELECT * INTO j FROM private.billing_reconciliation_jobs WHERE business_id=p_business AND claim_token=p_claim AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_retry_after IS NOT NULL THEN
  IF p_retry_after<0 OR p_retry_after>2147483647 THEN RAISE EXCEPTION 'invalid_retry_delay'; END IF;
  UPDATE private.billing_reconciliation_jobs SET claim_token=NULL,lease_until=NULL,claimed_generation=NULL,
   next_attempt_at=clock_timestamp()+make_interval(secs=>p_retry_after),
   consecutive_failures=consecutive_failures+CASE WHEN p_error IS NULL THEN 0 ELSE 1 END,
   last_error=CASE WHEN p_error IS NULL THEN last_error ELSE left(p_error,500) END WHERE business_id=p_business;
  IF p_error IS NULL AND p_retry_after>0 THEN PERFORM private.defer_external_service('asaas_background',p_retry_after); END IF;
  RETURN true;
 END IF;
 IF p_error IS NOT NULL THEN RAISE EXCEPTION 'phase_failure_requires_retry'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.business_subscriptions bs WHERE bs.business_id=p_business AND
   (bs.billing_action_request_id IS NOT NULL OR bs.reactivation_request_id IS NOT NULL OR (bs.pending_plan_change_type='downgrade' AND bs.pending_plan_effective_at<=clock_timestamp())
    OR bs.provider_sync_status IN ('pending','processing','retryable')))
  OR EXISTS(SELECT 1 FROM public.billing_checkout_sessions c WHERE c.business_id=p_business AND c.action='upgrade_proration'
   AND c.upgrade_applied_at IS NULL AND c.provider_checkout_id IS NOT NULL AND c.status IN ('active','unknown','paid')) INTO pending;
 SELECT least(clock_timestamp()+interval '6 hours',coalesce(min(bs.pending_plan_effective_at),'infinity'::timestamptz)) INTO due_at
 FROM public.business_subscriptions bs WHERE bs.business_id=p_business AND bs.pending_plan_change_type='downgrade' AND bs.pending_plan_effective_at>clock_timestamp();
 UPDATE private.billing_reconciliation_jobs SET claim_token=NULL,lease_until=NULL,claimed_generation=NULL,
  phase=CASE WHEN generation<>j.claimed_generation OR j.phase=3 THEN 0 ELSE j.phase+1 END,
  next_attempt_at=CASE WHEN generation<>j.claimed_generation OR j.phase<3 THEN j.next_attempt_at
    ELSE CASE WHEN pending THEN clock_timestamp()+interval '5 minutes' ELSE due_at END END,
  last_success_at=CASE WHEN j.phase=3 THEN clock_timestamp() ELSE last_success_at END,
  consecutive_failures=0,last_error=NULL WHERE business_id=p_business;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.finish_billing_reconciliation_phase(uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_billing_reconciliation_phase(uuid,uuid,text,integer) TO service_role;
COMMENT ON FUNCTION public.finish_billing_reconciliation_phase(uuid,uuid,text,integer) IS 'Fenced phase checkpoint or release. A successful pass schedules six-hour safety observation, pending business operations five minutes. New concurrent requests restart the pass. Provider waits and budget yields spend no failure attempt.';

CREATE FUNCTION public.release_unstarted_billing_events(p_worker text) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='5s' AS $$
DECLARE n integer;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 UPDATE public.billing_events SET processing_status='retryable',attempt_count=greatest(attempt_count-1,0),
 next_attempt_at=clock_timestamp(),locked_by=NULL,locked_at=NULL
 WHERE processing_status='processing' AND locked_by=p_worker AND processing_started_at IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.release_unstarted_billing_events(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.release_unstarted_billing_events(text) TO service_role;
COMMENT ON FUNCTION public.release_unstarted_billing_events(text) IS 'Returns unstarted token-owned event reservations immediately without consuming an attempt; started or replacement-owned events are untouched.';
CREATE FUNCTION public.release_unstarted_provider_syncs(p_worker text) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='5s' AS $$
DECLARE n integer;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 UPDATE public.business_subscriptions SET provider_sync_status='retryable',provider_sync_next_attempt_at=clock_timestamp(),
 provider_sync_locked_by=NULL,provider_sync_locked_at=NULL
 WHERE provider_sync_status='processing' AND provider_sync_locked_by=p_worker AND provider_sync_started_at IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.release_unstarted_provider_syncs(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.release_unstarted_provider_syncs(text) TO service_role;
COMMENT ON FUNCTION public.release_unstarted_provider_syncs(text) IS 'Releases only unstarted provider-sync reservations owned by the yielding worker; attempts and confirmed uncertain results are preserved.';

DROP INDEX IF EXISTS public.billing_events_processing_queue_idx;
CREATE INDEX billing_events_processing_queue_idx ON public.billing_events(received_at,id)
 WHERE event_origin IN ('webhook','reconciliation') AND processing_status IN ('pending','retryable','processing');
COMMENT ON INDEX public.billing_events_processing_queue_idx IS 'Active queue for both webhook and reconciliation events. Excludes completed history from claim and predecessor scans.';
