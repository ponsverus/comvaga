-- Dispatch/execution evidence is separate from per-object deletion attempts.
CREATE TABLE private.storage_worker_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source text NOT NULL CHECK(source IN ('dispatch','direct')),
 net_request_id bigint UNIQUE,
 dispatched_at timestamptz NOT NULL DEFAULT now(),
 worker_started_at timestamptz,
 worker_claim_token uuid,
 worker_lease_until timestamptz,
 worker_completed_at timestamptz,
 worker_result text CHECK(worker_result IN ('completed','failed')),
 worker_summary jsonb,
 http_checked_at timestamptz,
 http_status_code integer CHECK(http_status_code BETWEEN 100 AND 599),
 http_timed_out boolean,
 http_transport_failed boolean,
 CONSTRAINT storage_worker_source_check CHECK(source<>'dispatch' OR net_request_id IS NOT NULL),
 CONSTRAINT storage_worker_completion_check CHECK((worker_result IS NOT NULL)=(worker_completed_at IS NOT NULL)
  AND ((worker_claim_token IS NULL)=(worker_lease_until IS NULL)))
);
ALTER TABLE private.storage_worker_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.storage_worker_runs FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX storage_worker_recent_idx ON private.storage_worker_runs(dispatched_at DESC);
CREATE INDEX storage_worker_success_idx ON private.storage_worker_runs(dispatched_at DESC) WHERE worker_result='completed';
COMMENT ON TABLE private.storage_worker_runs IS 'Private thirty-day dispatch and execution evidence for the Storage deletion worker, including failures before any file is claimed. Not a copy of cron logs or per-file attempt history. Provider response bodies, credentials and object paths are not stored here.';
COMMENT ON COLUMN private.storage_worker_runs.id IS 'Correlation identifier passed from the SQL HTTP dispatcher to the Edge.';
COMMENT ON COLUMN private.storage_worker_runs.source IS 'dispatch for a persisted pg_net request or direct for an authenticated direct worker call.';
COMMENT ON COLUMN private.storage_worker_runs.net_request_id IS 'Local pg_net request identifier used to reconcile the transport result before its ephemeral response expires.';
COMMENT ON COLUMN private.storage_worker_runs.dispatched_at IS 'Ordering checkpoint for operational episodes; later verified successful dispatches supersede older unsuccessful requests.';
COMMENT ON COLUMN private.storage_worker_runs.worker_started_at IS 'Time the authenticated Edge acquired this run. Duplicate starts are refused.';
COMMENT ON COLUMN private.storage_worker_runs.worker_claim_token IS 'Unique run ownership token required to finalize; separate from per-file claim tokens.';
COMMENT ON COLUMN private.storage_worker_runs.worker_lease_until IS 'Two-minute run lease. Expiry is unconfirmed execution, not a proven file deletion error.';
COMMENT ON COLUMN private.storage_worker_runs.worker_completed_at IS 'Time the live run recorded a completed or failed execution result.';
COMMENT ON COLUMN private.storage_worker_runs.worker_result IS 'completed means the bounded processing cycle finished; it does not prove every file was removed. Per-file evidence remains in the queue.';
COMMENT ON COLUMN private.storage_worker_runs.worker_summary IS 'Bounded counters from a completed processing cycle; no recipient, path or raw provider data.';
COMMENT ON COLUMN private.storage_worker_runs.http_checked_at IS 'Time pg_net response status was copied into this durable ledger.';
COMMENT ON COLUMN private.storage_worker_runs.http_status_code IS 'Transport response status; HTTP success alone never substitutes for worker completion.';
COMMENT ON COLUMN private.storage_worker_runs.http_timed_out IS 'Whether pg_net recorded a timeout; later actual worker completion takes precedence.';
COMMENT ON COLUMN private.storage_worker_runs.http_transport_failed IS 'Sanitized indication of a transport error without persisting its raw message.';
COMMENT ON INDEX private.storage_worker_recent_idx IS 'Bounds episode and retention queries by dispatch time.';
COMMENT ON INDEX private.storage_worker_success_idx IS 'Finds the latest verified successful worker execution.';

CREATE FUNCTION public.begin_storage_worker_run(p_secret text,p_run_id uuid DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r private.storage_worker_runs; token uuid;
BEGIN
 PERFORM private.assert_storage_worker(p_secret);
 IF p_run_id IS NULL THEN
  INSERT INTO private.storage_worker_runs(source) VALUES('direct') RETURNING * INTO r;
 ELSE
  SELECT * INTO r FROM private.storage_worker_runs WHERE id=p_run_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'storage_worker_run_not_found'; END IF;
 END IF;
 IF r.worker_started_at IS NOT NULL OR r.worker_result IS NOT NULL THEN RETURN NULL; END IF;
 -- An old request arriving after transport expiry must not start a fresh workload.
 IF r.dispatched_at<now()-interval '2 minutes' THEN RETURN NULL; END IF;
 token:=gen_random_uuid();
 UPDATE private.storage_worker_runs SET worker_started_at=now(),worker_claim_token=token,
  worker_lease_until=now()+interval '2 minutes' WHERE id=r.id;
 RETURN jsonb_build_object('id',r.id,'claim_token',token);
END $$;
REVOKE ALL ON FUNCTION public.begin_storage_worker_run(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.begin_storage_worker_run(text,uuid) TO service_role;
COMMENT ON FUNCTION public.begin_storage_worker_run(text,uuid) IS 'Service-and-secret authenticated run acquisition. Fences duplicate and expired dispatches before processing any file; direct calls also receive a durable run.';

CREATE FUNCTION public.finish_storage_worker_run(p_id uuid,p_claim uuid,p_secret text,p_result text,p_summary jsonb DEFAULT NULL)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE recorded boolean; k text; total integer:=0;
BEGIN
 PERFORM private.assert_storage_worker(p_secret);
 IF p_result IS NULL OR p_result NOT IN ('completed','failed') THEN RAISE EXCEPTION 'invalid_storage_worker_result'; END IF;
 IF p_result='completed' THEN
  IF p_summary IS NULL OR jsonb_typeof(p_summary)<>'object' OR pg_column_size(p_summary)>1024
   OR (SELECT count(*) FROM jsonb_object_keys(p_summary))<>4 THEN RAISE EXCEPTION 'invalid_storage_worker_summary'; END IF;
  FOREACH k IN ARRAY ARRAY['processed','skipped','recorded','unconfirmed'] LOOP
   IF jsonb_typeof(p_summary->k) IS DISTINCT FROM 'number' OR (p_summary->>k)!~'^[0-9]{1,3}$'
    OR (p_summary->>k)::integer>100 THEN RAISE EXCEPTION 'invalid_storage_worker_summary'; END IF;
   IF k<>'processed' THEN total:=total+(p_summary->>k)::integer; END IF;
  END LOOP;
  IF total<>(p_summary->>'processed')::integer THEN RAISE EXCEPTION 'invalid_storage_worker_summary'; END IF;
 ELSIF p_summary IS NOT NULL THEN RAISE EXCEPTION 'invalid_storage_worker_summary'; END IF;
 UPDATE private.storage_worker_runs SET worker_result=p_result,worker_summary=p_summary,
  worker_completed_at=now(),worker_claim_token=NULL,worker_lease_until=NULL
 WHERE id=p_id AND worker_result IS NULL AND worker_claim_token=p_claim AND worker_lease_until>now()
 RETURNING true INTO recorded;
 RETURN coalesce(recorded,false);
END $$;
REVOKE ALL ON FUNCTION public.finish_storage_worker_run(uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.finish_storage_worker_run(uuid,uuid,text,text,jsonb) TO service_role;
COMMENT ON FUNCTION public.finish_storage_worker_run(uuid,uuid,text,text,jsonb) IS 'Finalizes only the live run claim with bounded counters or a sanitized failed outcome. A late result cannot overwrite another execution or invent file success.';

CREATE INDEX monitor_storage_worker_episode_idx ON private.monitor_occurrences(opened_at DESC)
 WHERE rule_code='storage_worker_unhealthy';
COMMENT ON INDEX private.monitor_storage_worker_episode_idx IS 'Finds the existing Storage worker incident and its durable episode checkpoints.';

CREATE FUNCTION private.refresh_storage_worker_monitoring() RETURNS integer LANGUAGE plpgsql
 SET search_path='' AS $$
DECLARE good_at timestamptz; last_case private.monitor_occurrences; first_bad uuid; last_bad timestamptz;
 bad_count integer; samples jsonb; changed integer:=0; added integer;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('storage-worker-monitoring',0)) THEN RETURN 0; END IF;
 UPDATE private.storage_worker_runs r SET http_checked_at=now(),http_status_code=h.status_code,
  http_timed_out=coalesce(h.timed_out,false),http_transport_failed=nullif(h.error_msg,'') IS NOT NULL
 FROM net._http_response h WHERE r.net_request_id=h.id AND r.http_checked_at IS NULL;
 SELECT * INTO last_case FROM private.monitor_occurrences WHERE rule_code='storage_worker_unhealthy'
  ORDER BY opened_at DESC,id DESC LIMIT 1;
 SELECT greatest(max(dispatched_at),(last_case.evidence->'initial'->>'baseline_success_at')::timestamptz,
  (last_case.evidence->>'recovery_dispatch_at')::timestamptz) INTO good_at
 FROM private.storage_worker_runs WHERE worker_result='completed';
 -- Preserve a successful checkpoint before the thirty-day ledger retention runs.
 IF good_at IS NOT NULL THEN
  UPDATE private.monitor_occurrences m SET evidence=m.evidence||jsonb_build_object('recovery_dispatch_at',good_at)
  WHERE rule_code='storage_worker_unhealthy'
   AND good_at>(m.evidence->'initial'->>'last_bad_dispatch_at')::timestamptz
   AND (m.evidence->>'recovery_dispatch_at' IS NULL OR (m.evidence->>'recovery_dispatch_at')::timestamptz<good_at);
 END IF;
 UPDATE private.monitor_occurrences SET status='resolved',resolved_at=now(),resolution_source='automatic',
  resolution_outcome='storage_worker_execution_recovered'
 WHERE rule_code='storage_worker_unhealthy' AND status='open' AND evidence->>'recovery_dispatch_at' IS NOT NULL
  AND (email_status='accepted' OR (email_status='pending' AND email_last_attempt_at IS NULL));
 -- A mature recorded dispatch, never mere queue age, is the evidence for this signal.
 WITH bad AS MATERIALIZED (
  SELECT r.*,CASE WHEN worker_result='failed' THEN 'worker_failed'
   WHEN http_status_code BETWEEN 400 AND 599 THEN 'http_rejected'
   ELSE 'worker_unconfirmed' END AS reason
  FROM private.storage_worker_runs r
  WHERE dispatched_at<now()-interval '5 minutes' AND (good_at IS NULL OR dispatched_at>good_at)
   AND worker_result IS DISTINCT FROM 'completed'
 ), first_two AS (
  SELECT * FROM bad ORDER BY dispatched_at,id LIMIT 2
 )
 SELECT (SELECT count(*)::integer FROM bad),
  (SELECT id FROM bad ORDER BY dispatched_at,id LIMIT 1),
  (SELECT max(dispatched_at) FROM bad),
  (SELECT jsonb_agg(jsonb_build_object('run_id',id,'at',dispatched_at,'started',worker_started_at IS NOT NULL,
    'http_status',http_status_code,'reason',reason) ORDER BY dispatched_at,id) FROM first_two)
 INTO bad_count,first_bad,last_bad,samples;
 IF bad_count>=2 THEN
  -- Manual acknowledgement suppresses an unchanged episode; new success permits a new one.
  IF last_case.id IS NOT NULL AND last_case.evidence->>'recovery_dispatch_at' IS NULL
   AND coalesce((last_case.evidence->'initial'->>'baseline_success_at')::timestamptz,'epoch')>=coalesce(good_at,'epoch') THEN
   UPDATE private.monitor_occurrences SET last_seen_at=now(),
    evidence=evidence||jsonb_build_object('latest_bad_count',bad_count,'latest_bad_dispatch_at',last_bad)
    WHERE id=last_case.id AND status='open';
  ELSE
   INSERT INTO private.monitor_occurrences(case_key,rule_code,evidence) VALUES(
    'storage_worker:'||first_bad::text,'storage_worker_unhealthy',jsonb_build_object('initial',
     jsonb_build_object('baseline_success_at',good_at,'last_bad_dispatch_at',last_bad,'bad_count',bad_count,'samples',samples)))
   ON CONFLICT(case_key) DO NOTHING;
   GET DIAGNOSTICS added=ROW_COUNT;changed:=changed+added;
  END IF;
 END IF;
 -- The existing per-file uncertainty counter includes actual started attempts only.
 INSERT INTO private.monitor_occurrences(case_key,rule_code,evidence)
 SELECT 'storage_delete:'||q.id::text,'storage_delete_unconfirmed',jsonb_build_object('initial',
  jsonb_build_object('queue_id',q.id,'bucket',q.bucket,'object_id',q.object_id,'object_version',q.object_version,
   'uncertain_count',q.uncertain_count,'attempts',q.attempt_count,'last_attempt_at',q.last_attempt_at))
 FROM public.storage_delete_queue q WHERE q.status IN ('pending','uncertain') AND q.uncertain_count>=2
  AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.id=q.object_id AND o.version=q.object_version AND o.bucket_id=q.bucket AND o.name=q.path)
  AND NOT ((q.bucket='logos' AND EXISTS(SELECT 1 FROM public.businesses WHERE logo_path IN(q.path,q.bucket||'/'||q.path)))
   OR (q.bucket='avatars' AND EXISTS(SELECT 1 FROM public.clients WHERE avatar_path IN(q.path,q.bucket||'/'||q.path)))
   OR (q.bucket='galleries' AND EXISTS(SELECT 1 FROM public.galleries WHERE path IN(q.path,q.bucket||'/'||q.path))))
 ON CONFLICT(case_key) DO NOTHING;
 GET DIAGNOSTICS added=ROW_COUNT;changed:=changed+added;
 -- Reconcile exact targets, never infer recovery merely because an old log was purged.
 UPDATE private.monitor_occurrences m SET evidence=m.evidence||jsonb_build_object('file_recovered_at',now())
 WHERE m.rule_code='storage_delete_unconfirmed' AND m.status='open' AND m.evidence->>'file_recovered_at' IS NULL
  AND (EXISTS(SELECT 1 FROM public.storage_delete_queue q WHERE 'storage_delete:'||q.id::text=m.case_key AND q.status IN ('succeeded','skipped'))
   OR NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.id=(m.evidence->'initial'->>'object_id')::uuid
     AND o.version=m.evidence->'initial'->>'object_version'));
 UPDATE private.monitor_occurrences SET status='resolved',resolved_at=now(),resolution_source='automatic',
  resolution_outcome='storage_file_result_recovered'
 WHERE rule_code='storage_delete_unconfirmed' AND status='open' AND evidence->>'file_recovered_at' IS NOT NULL
  AND (email_status='accepted' OR (email_status='pending' AND email_last_attempt_at IS NULL));
 RETURN changed;
END $$;
REVOKE ALL ON FUNCTION private.refresh_storage_worker_monitoring() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.refresh_storage_worker_monitoring() IS 'Supervises two mature unsuccessful worker dispatches or two genuine per-file uncertain attempts without counting backlog as errors. Actual worker completion overrides transport uncertainty; per-file and run cases reuse existing central delivery ownership and immutable initial evidence.';
