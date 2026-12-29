-- A resumable daily work cursor, not a copy of pg_cron history or subscription data.
CREATE TABLE private.billing_overdue_cycles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 local_date date NOT NULL UNIQUE,
 origin_run_id uuid REFERENCES private.billing_worker_runs(id) ON DELETE SET NULL,
 status text NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed')),
 cursor_business_id uuid,
 upper_business_id uuid,
 business_id uuid,
 provider_subscription_id text,
 work jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(work)='object' AND octet_length(work::text)<2000000),
 summary jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(summary)='object'),
 claim_token uuid,
 lease_until timestamptz,
 last_dispatched_at timestamptz,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 started_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 failure_samples jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(failure_samples)='array' AND jsonb_array_length(failure_samples)<=10),
 last_error text,
 step_failures integer NOT NULL DEFAULT 0 CHECK(step_failures>=0),
 CHECK((claim_token IS NULL)=(lease_until IS NULL)),
 CHECK((status='completed')=(completed_at IS NOT NULL))
);
ALTER TABLE private.billing_overdue_cycles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.billing_overdue_cycles FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX billing_overdue_due_idx ON private.billing_overdue_cycles(next_attempt_at,started_at) WHERE status='running';
COMMENT ON TABLE private.billing_overdue_cycles IS 'Durable bounded daily Asaas overdue-review workflow. Stores only continuation state missing from cron; existing financial records remain authoritative. Leases fence stale checkpoints and completed daily cycles retain thirty days of evidence unless an incident is open.';
COMMENT ON COLUMN private.billing_overdue_cycles.id IS 'Logical daily review identity, shared by every continuation.';
COMMENT ON COLUMN private.billing_overdue_cycles.local_date IS 'Sao Paulo date of the scheduled review; actual charge due-date checks use the current Sao Paulo date when work resumes.';
COMMENT ON COLUMN private.billing_overdue_cycles.origin_run_id IS 'Initial dispatcher evidence; retained workflow does not depend on dispatch-log retention.';
COMMENT ON COLUMN private.billing_overdue_cycles.status IS 'Logical completion, independent from successful individual Edge slices.';
COMMENT ON COLUMN private.billing_overdue_cycles.cursor_business_id IS 'Last fully processed business UUID for stable keyset traversal.';
COMMENT ON COLUMN private.billing_overdue_cycles.upper_business_id IS 'Upper traversal bound frozen at cycle creation; later businesses are covered next day.';
COMMENT ON COLUMN private.billing_overdue_cycles.business_id IS 'Current business being processed; its eligibility is reread before every step.';
COMMENT ON COLUMN private.billing_overdue_cycles.provider_subscription_id IS 'Provider identity frozen for current work; mismatches stop use of its checkpoints.';
COMMENT ON COLUMN private.billing_overdue_cycles.work IS 'Transient phase, payment-page offset and candidate payment IDs. No cached eligibility authorizes a financial mutation.';
COMMENT ON COLUMN private.billing_overdue_cycles.summary IS 'Cumulative completed work and bounded safe failure evidence for the logical cycle.';
COMMENT ON COLUMN private.billing_overdue_cycles.claim_token IS 'Current lease identity; older workers cannot checkpoint or dispatch over a newer lease.';
COMMENT ON COLUMN private.billing_overdue_cycles.lease_until IS 'Expiry permits recovery after a worker disappears; network requests have shorter deadlines.';
COMMENT ON COLUMN private.billing_overdue_cycles.last_dispatched_at IS 'Most recent continuation dispatch; prevents the recovery check from dispatching duplicates while its HTTP request starts.';
COMMENT ON COLUMN private.billing_overdue_cycles.next_attempt_at IS 'Earliest allowed continuation, including provider Retry-After pauses.';
COMMENT ON COLUMN private.billing_overdue_cycles.started_at IS 'Initial logical-cycle creation time used for elapsed-time supervision.';
COMMENT ON COLUMN private.billing_overdue_cycles.updated_at IS 'Last committed progress; allows stalled work to be distinguished from active work.';
COMMENT ON COLUMN private.billing_overdue_cycles.completed_at IS 'Set only after the complete bounded traversal finishes.';
COMMENT ON COLUMN private.billing_overdue_cycles.failure_samples IS 'First ten safe confirmed step-error observations; survive successful later checkpoints and contain no provider bodies or payment details.';
COMMENT ON COLUMN private.billing_overdue_cycles.last_error IS 'Safe failure category, never provider bodies, credentials or personal data.';
COMMENT ON COLUMN private.billing_overdue_cycles.step_failures IS 'Consecutive confirmed step errors; cooperative yields and provider pauses do not consume retries.';

CREATE FUNCTION private.overdue_scan_enabled() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM cron.job WHERE jobname='suspend-subscriptions-after-two-overdue-charges' AND active)
$$;
REVOKE ALL ON FUNCTION private.overdue_scan_enabled() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.overdue_scan_enabled() IS 'Uses the daily scheduler activation as the authority for continuations; paused clones cannot dispatch work.';

CREATE FUNCTION public.claim_overdue_scan(p_run_id uuid DEFAULT NULL,p_cycle_id uuid DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c private.billing_overdue_cycles; d date:=(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 IF NOT private.overdue_scan_enabled() THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('billing_overdue_scan',0));
 IF p_run_id IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM private.billing_worker_runs WHERE id=p_run_id AND source='daily_overdue_cron') THEN RAISE EXCEPTION 'invalid_overdue_origin'; END IF;
  INSERT INTO private.billing_overdue_cycles(local_date,origin_run_id,upper_business_id)
   SELECT d,p_run_id,(SELECT business_id FROM public.business_subscriptions WHERE provider='asaas'
    AND provider_subscription_id IS NOT NULL AND provider_status IN ('ACTIVE','INACTIVE') ORDER BY business_id DESC LIMIT 1)
   ON CONFLICT(local_date) DO NOTHING;
 END IF;
 IF EXISTS(SELECT 1 FROM private.billing_overdue_cycles WHERE status='running' AND lease_until>clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT * INTO c FROM private.billing_overdue_cycles WHERE status='running' AND next_attempt_at<=clock_timestamp()
  AND (p_cycle_id IS NULL OR id=p_cycle_id) ORDER BY started_at,id LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE private.billing_overdue_cycles SET claim_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '2 minutes',updated_at=clock_timestamp()
  WHERE id=c.id RETURNING * INTO c;
 RETURN to_jsonb(c);
END $$;
REVOKE ALL ON FUNCTION public.claim_overdue_scan(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_overdue_scan(uuid,uuid) TO service_role;
COMMENT ON FUNCTION public.claim_overdue_scan(uuid,uuid) IS 'Creates at most one daily review and leases the oldest due cycle. Duplicate or overlapping requests do not run another review.';

CREATE FUNCTION public.checkpoint_overdue_scan(p_id uuid,p_claim uuid,p_work jsonb,p_summary jsonb,p_advance boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c private.billing_overdue_cycles; b record;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 SELECT * INTO c FROM private.billing_overdue_cycles WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'running' OR c.claim_token IS DISTINCT FROM p_claim OR c.lease_until<=clock_timestamp() THEN RETURN NULL; END IF;
 IF p_advance THEN c.cursor_business_id:=c.business_id;c.business_id:=NULL;c.provider_subscription_id:=NULL; END IF;
 IF c.business_id IS NULL THEN
  SELECT business_id,provider_subscription_id INTO b FROM public.business_subscriptions
   WHERE provider='asaas' AND provider_subscription_id IS NOT NULL AND provider_status IN ('ACTIVE','INACTIVE')
    AND (c.cursor_business_id IS NULL OR business_id>c.cursor_business_id) AND business_id<=c.upper_business_id ORDER BY business_id LIMIT 1;
  c.business_id:=b.business_id;c.provider_subscription_id:=b.provider_subscription_id;
  p_work:='{"phase":"scan","offset":0,"overdue":[]}'::jsonb;
  IF c.business_id IS NULL THEN c.status:='completed';c.completed_at:=clock_timestamp(); END IF;
 END IF;
 UPDATE private.billing_overdue_cycles SET status=c.status,completed_at=c.completed_at,
  cursor_business_id=c.cursor_business_id,business_id=c.business_id,provider_subscription_id=c.provider_subscription_id,
  work=CASE WHEN c.status='completed' THEN '{}'::jsonb ELSE p_work END,summary=p_summary,
  step_failures=0,last_error=NULL,updated_at=clock_timestamp(),
  claim_token=CASE WHEN c.status='completed' THEN NULL ELSE c.claim_token END,
  lease_until=CASE WHEN c.status='completed' THEN NULL ELSE clock_timestamp()+interval '2 minutes' END
 WHERE id=c.id RETURNING * INTO c;
 RETURN to_jsonb(c);
END $$;
REVOKE ALL ON FUNCTION public.checkpoint_overdue_scan(uuid,uuid,jsonb,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.checkpoint_overdue_scan(uuid,uuid,jsonb,jsonb,boolean) TO service_role;
COMMENT ON FUNCTION public.checkpoint_overdue_scan(uuid,uuid,jsonb,jsonb,boolean) IS 'Fences phase progress and advances by business UUID only after a business finishes. Completion means the entire cycle is done.';

CREATE FUNCTION public.release_overdue_scan(p_id uuid,p_claim uuid,p_error text DEFAULT NULL,p_retry_after integer DEFAULT 0)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c private.billing_overdue_cycles;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 UPDATE private.billing_overdue_cycles SET claim_token=NULL,lease_until=NULL,
  next_attempt_at=clock_timestamp()+make_interval(secs=>greatest(0,p_retry_after)),
  last_dispatched_at=CASE WHEN p_retry_after=0 THEN clock_timestamp() ELSE last_dispatched_at END,
  failure_samples=CASE WHEN p_error IS NOT NULL AND jsonb_array_length(failure_samples)<10 THEN failure_samples||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'business_id',business_id,'phase',work->>'phase','error',left(p_error,120))) ELSE failure_samples END,
  last_error=left(p_error,120),step_failures=step_failures+CASE WHEN p_error IS NULL THEN 0 ELSE 1 END,
  updated_at=clock_timestamp()
 WHERE id=p_id AND status='running' AND claim_token=p_claim AND lease_until>clock_timestamp() RETURNING * INTO c;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_retry_after=0 AND private.overdue_scan_enabled() THEN
  PERFORM private.dispatch_billing_worker('overdue_continuation',jsonb_build_object('overdue_cycle_id',p_id),120000,NULL);
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.release_overdue_scan(uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.release_overdue_scan(uuid,uuid,text,integer) TO service_role;
COMMENT ON FUNCTION public.release_overdue_scan(uuid,uuid,text,integer) IS 'Releases a slice with an immediate continuation or durable provider backoff. A lost lease cannot dispatch over newer work.';

CREATE FUNCTION private.resume_due_overdue_scans() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c private.billing_overdue_cycles;
BEGIN
 IF NOT private.overdue_scan_enabled() THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('billing_overdue_scan',0));
 IF EXISTS(SELECT 1 FROM private.billing_overdue_cycles WHERE status='running' AND lease_until>clock_timestamp()) THEN RETURN; END IF;
 SELECT * INTO c FROM private.billing_overdue_cycles WHERE status='running' AND next_attempt_at<=clock_timestamp()
  AND (lease_until IS NULL OR lease_until<=clock_timestamp())
  AND (last_dispatched_at IS NULL OR last_dispatched_at<clock_timestamp()-interval '2 minutes') ORDER BY started_at,id LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 -- Reserve the dispatch window too, so immediate and recovery dispatches do not fan out.
 UPDATE private.billing_overdue_cycles SET last_dispatched_at=clock_timestamp() WHERE id=c.id;
 PERFORM private.dispatch_billing_worker('overdue_continuation',jsonb_build_object('overdue_cycle_id',c.id),120000,NULL);
END $$;
REVOKE ALL ON FUNCTION private.resume_due_overdue_scans() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.resume_due_overdue_scans() IS 'Cheap indexed recovery check; dispatches only unfinished due work after a lost slice or provider wait. Never creates a new daily cycle.';

ALTER TABLE private.billing_worker_runs DROP CONSTRAINT billing_worker_runs_source_check;
ALTER TABLE private.billing_worker_runs ADD CONSTRAINT billing_worker_runs_source_check CHECK(source IN ('hourly_cron','webhook_trigger','daily_overdue_cron','overdue_continuation'));
CREATE OR REPLACE FUNCTION private.dispatch_billing_worker(p_source text, p_body jsonb, p_timeout_ms integer, p_billing_event_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_url text;
  v_secret text;
  v_run_id uuid := gen_random_uuid();
  v_request_id bigint;
begin
  if p_source not in ('hourly_cron', 'webhook_trigger', 'daily_overdue_cron','overdue_continuation')
     or p_body is null or jsonb_typeof(p_body) <> 'object'
     or p_timeout_ms not between 1000 and 120000 then
    raise exception 'invalid_billing_worker_dispatch';
  end if;
  select nullif(trim(decrypted_secret), '') into v_url
    from vault.decrypted_secrets where name = 'SUPABASE_PROJECT_URL' limit 1;
  select nullif(trim(decrypted_secret), '') into v_secret
    from vault.decrypted_secrets where name = 'BILLING_WORKER_SECRET' limit 1;
  if v_url is null or v_secret is null then
    raise exception 'billing_worker_dispatch_configuration_missing';
  end if;
  v_request_id := net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/process-billing-events',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-billing-worker-secret', v_secret),
    body := p_body || jsonb_build_object('billing_worker_run_id', v_run_id),
    timeout_milliseconds := p_timeout_ms
  );
  if v_request_id is null then
    raise exception 'billing_worker_dispatch_request_id_missing';
  end if;
  insert into private.billing_worker_runs
    (id, source, billing_event_id, net_request_id, request_timeout_ms)
  values
    (v_run_id, p_source, p_billing_event_id, v_request_id, p_timeout_ms);
  return v_run_id;
end;
$function$
;

CREATE FUNCTION public.authorize_overdue_mutation(p_id uuid,p_claim uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c private.billing_overdue_cycles;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 SELECT * INTO c FROM private.billing_overdue_cycles WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'running' OR c.claim_token IS DISTINCT FROM p_claim OR c.lease_until<=clock_timestamp()
  OR NOT private.overdue_scan_enabled() THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.business_subscriptions b WHERE b.business_id=c.business_id
  AND b.provider='asaas' AND b.provider_subscription_id=c.provider_subscription_id AND b.provider_sync_status='synced'
  AND b.reactivation_request_id IS NULL AND b.provider_status IN ('ACTIVE','INACTIVE')
  AND (b.provider_status='INACTIVE' OR (b.cancel_at IS NULL AND b.canceled_at IS NULL))) THEN RETURN false; END IF;
 UPDATE private.billing_overdue_cycles SET lease_until=clock_timestamp()+interval '2 minutes' WHERE id=c.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.authorize_overdue_mutation(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.authorize_overdue_mutation(uuid,uuid) TO service_role;
COMMENT ON FUNCTION public.authorize_overdue_mutation(uuid,uuid) IS 'Checks current ownership and local eligibility immediately before a financial mutation, renewing the lease without erasing failure evidence.';
