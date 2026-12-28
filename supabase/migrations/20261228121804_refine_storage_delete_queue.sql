-- Expand first; the worker is activated in a separate atomic migration.
ALTER TABLE public.storage_delete_queue
 ADD COLUMN status text NOT NULL DEFAULT 'pending',
 ADD COLUMN attempt_count integer NOT NULL DEFAULT 0,
 ADD COLUMN failure_count integer NOT NULL DEFAULT 0,
 ADD COLUMN failure_events jsonb NOT NULL DEFAULT '[]',
 ADD COLUMN uncertain_count integer NOT NULL DEFAULT 0,
 ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN claim_token uuid,
 ADD COLUMN lease_until timestamptz,
 ADD COLUMN attempt_started_at timestamptz,
 ADD COLUMN last_attempt_at timestamptz,
 ADD COLUMN finished_at timestamptz,
 ADD COLUMN object_id uuid,
 ADD COLUMN object_version text,
 ADD COLUMN last_reason text,
 ADD COLUMN resolution_note text,
 ADD CONSTRAINT storage_delete_status_check CHECK(status IN ('pending','processing','uncertain','succeeded','skipped','failed')),
 ADD CONSTRAINT storage_delete_counts_check CHECK(attempt_count>=0 AND failure_count BETWEEN 0 AND 2
   AND uncertain_count>=0 AND jsonb_typeof(failure_events)='array' AND jsonb_array_length(failure_events)=failure_count),
 ADD CONSTRAINT storage_delete_claim_check CHECK((status='processing')=(claim_token IS NOT NULL AND lease_until IS NOT NULL)
   AND ((status IN ('succeeded','skipped','failed'))=(finished_at IS NOT NULL)));
UPDATE public.storage_delete_queue q SET object_id=o.id,object_version=o.version
 FROM storage.objects o WHERE o.bucket_id=q.bucket AND o.name=q.path;
ALTER TABLE public.storage_delete_queue ENABLE ROW LEVEL SECURITY;
CREATE INDEX storage_delete_due_idx ON public.storage_delete_queue(next_attempt_at,created_at)
 WHERE status IN ('pending','uncertain');
CREATE INDEX storage_delete_lease_idx ON public.storage_delete_queue(lease_until) WHERE status='processing';
CREATE INDEX storage_delete_failed_idx ON public.storage_delete_queue(id) WHERE status='failed' AND failure_count=2;
CREATE INDEX storage_delete_retention_idx ON public.storage_delete_queue(finished_at) WHERE status IN ('succeeded','skipped');

CREATE FUNCTION private.assert_storage_worker(p_secret text) RETURNS void LANGUAGE plpgsql
 SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role'
  OR nullif(p_secret,'') IS NULL OR NOT EXISTS(SELECT 1 FROM vault.decrypted_secrets
   WHERE name='STORAGE_CRON_SECRET' AND decrypted_secret=p_secret) THEN
  RAISE EXCEPTION 'access_denied' USING ERRCODE='42501';
 END IF;
END $$;

CREATE FUNCTION private.refresh_storage_delete_queue() RETURNS void LANGUAGE plpgsql
 SET search_path='' AS $$
BEGIN
 UPDATE public.storage_delete_queue SET
  status=CASE WHEN attempt_started_at IS NULL THEN 'pending' ELSE 'uncertain' END,
  uncertain_count=uncertain_count+CASE WHEN attempt_started_at IS NULL THEN 0 ELSE 1 END,
  last_reason=CASE WHEN attempt_started_at IS NULL THEN 'claim_expired' ELSE 'worker_interrupted' END,
  next_attempt_at=CASE WHEN attempt_started_at IS NULL THEN now() ELSE now()+interval '15 minutes' END,
  claim_token=NULL,lease_until=NULL,attempt_started_at=NULL
 WHERE status='processing' AND lease_until<=now();
 -- Only reconcile exhausted items; never attribute waiting time to a failed attempt.
 UPDATE public.storage_delete_queue q SET status=CASE WHEN EXISTS(SELECT 1 FROM storage.objects o
   WHERE o.bucket_id=q.bucket AND o.name=q.path) THEN 'skipped' ELSE 'succeeded' END,
   last_reason='target_no_longer_present',finished_at=now()
 WHERE q.status='failed' AND q.failure_count=2 AND NOT EXISTS(SELECT 1 FROM storage.objects o
   WHERE o.id=q.object_id AND o.bucket_id=q.bucket AND o.name=q.path AND o.version=q.object_version);
 -- Do not invalidate a sender claim or lose an uncertain provider acceptance.
 UPDATE private.monitor_occurrences m SET status='resolved',resolved_at=now(),
  resolution_source='automatic',resolution_outcome='storage_target_resolved'
 WHERE m.rule_code='storage_delete_failed' AND m.status='open'
  AND (m.email_status='accepted' OR (m.email_status='pending' AND m.email_last_attempt_at IS NULL))
  AND NOT EXISTS(SELECT 1 FROM public.storage_delete_queue q
    WHERE 'storage_delete:'||q.id::text=m.case_key AND q.status='failed' AND q.failure_count=2);
END $$;

CREATE FUNCTION public.claim_storage_delete(p_secret text) RETURNS jsonb LANGUAGE plpgsql
 SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM private.assert_storage_worker(p_secret);
 RETURN NULL; -- Staged deployment: activated only after the new Edge is published.
END $$;

CREATE FUNCTION public.begin_storage_delete(p_id uuid,p_claim uuid,p_secret text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.storage_delete_queue; why text;
BEGIN
 PERFORM private.assert_storage_worker(p_secret);
 SELECT * INTO q FROM public.storage_delete_queue WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR q.status<>'processing' OR q.claim_token IS DISTINCT FROM p_claim
  OR q.lease_until<=now() OR q.attempt_started_at IS NOT NULL THEN RETURN NULL; END IF;
 IF NOT ((q.bucket='logos' AND q.path~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/logo[.]webp$')
  OR (q.bucket='avatars' AND q.path~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/avatar-[0-9]+[.]webp$')
  OR (q.bucket='galleries' AND q.path~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$')) THEN why:='invalid_path';
 ELSIF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id=q.bucket AND name=q.path) THEN why:='already_absent';
 ELSIF q.object_version IS NULL OR q.object_id IS NULL THEN why:='missing_object_identity';
 ELSIF NOT EXISTS(SELECT 1 FROM storage.objects WHERE id=q.object_id AND bucket_id=q.bucket
  AND name=q.path AND version=q.object_version) THEN why:='object_replaced';
 ELSIF (q.bucket='logos' AND EXISTS(SELECT 1 FROM public.businesses WHERE logo_path IN(q.path,q.bucket||'/'||q.path)))
  OR (q.bucket='avatars' AND EXISTS(SELECT 1 FROM public.clients WHERE avatar_path IN(q.path,q.bucket||'/'||q.path)))
  OR (q.bucket='galleries' AND EXISTS(SELECT 1 FROM public.galleries WHERE path IN(q.path,q.bucket||'/'||q.path))) THEN why:='referenced'; END IF;
 IF why IS NOT NULL THEN
  UPDATE public.storage_delete_queue SET status=CASE WHEN why='already_absent' THEN 'succeeded' ELSE 'skipped' END,
   last_reason=why,finished_at=now(),claim_token=NULL,lease_until=NULL WHERE id=q.id;
  RETURN jsonb_build_object('ready',false,'reason',why);
 END IF;
 UPDATE public.storage_delete_queue SET attempt_count=attempt_count+1,attempt_started_at=now(),last_attempt_at=now() WHERE id=q.id;
 RETURN jsonb_build_object('ready',true,'bucket',q.bucket,'path',q.path,'version',q.object_version);
END $$;

CREATE FUNCTION public.finish_storage_delete(p_id uuid,p_claim uuid,p_secret text,p_outcome text,p_http_status integer DEFAULT NULL)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.storage_delete_queue; s text; why text; failures integer; events jsonb;
BEGIN
 PERFORM private.assert_storage_worker(p_secret);
 IF p_outcome NOT IN ('accepted','http_error','uncertain') OR p_outcome IS NULL
  OR (p_outcome='http_error' AND (p_http_status IS NULL OR p_http_status<400 OR p_http_status>599)) THEN
  RAISE EXCEPTION 'invalid_storage_result'; END IF;
 SELECT * INTO q FROM public.storage_delete_queue WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR q.status<>'processing' OR q.claim_token IS DISTINCT FROM p_claim
  OR q.lease_until<=now() OR q.attempt_started_at IS NULL THEN RETURN false; END IF;
 failures:=q.failure_count;events:=q.failure_events;
 IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE id=q.object_id AND bucket_id=q.bucket AND name=q.path AND version=q.object_version) THEN
  s:=CASE WHEN EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id=q.bucket AND name=q.path) THEN 'skipped' ELSE 'succeeded' END;
  why:='target_no_longer_present';
 ELSIF p_outcome='http_error' THEN
  failures:=failures+1;
  events:=events||jsonb_build_array(jsonb_build_object('attempt',q.attempt_count,'at',now(),'http_status',p_http_status));
  s:=CASE WHEN failures=2 THEN 'failed' ELSE 'pending' END;why:='storage_http_error';
 ELSE s:='uncertain';why:=CASE WHEN p_outcome='accepted' THEN 'deletion_not_confirmed' ELSE 'transport_unconfirmed' END;
 END IF;
 UPDATE public.storage_delete_queue SET status=s,failure_count=failures,failure_events=events,
  uncertain_count=uncertain_count+CASE WHEN s='uncertain' THEN 1 ELSE 0 END,
  next_attempt_at=now()+interval '15 minutes',last_reason=why,
  finished_at=CASE WHEN s IN ('failed','succeeded','skipped') THEN now() END,
  claim_token=NULL,lease_until=NULL,attempt_started_at=NULL WHERE id=q.id;
 RETURN true;
END $$;

CREATE FUNCTION private.resolve_storage_delete(p_id uuid,p_note text) RETURNS boolean LANGUAGE plpgsql
 SET search_path='' AS $$
DECLARE q public.storage_delete_queue;
BEGIN
 IF nullif(btrim(p_note),'') IS NULL OR length(p_note)>500 THEN RAISE EXCEPTION 'resolution_note_required'; END IF;
 SELECT * INTO q FROM public.storage_delete_queue WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF q.status='processing' AND q.lease_until>now() THEN RAISE EXCEPTION 'storage_delete_in_progress'; END IF;
 IF EXISTS(SELECT 1 FROM storage.objects WHERE id=q.object_id AND bucket_id=q.bucket AND name=q.path AND version=q.object_version) THEN
  RAISE EXCEPTION 'storage_target_still_present'; END IF;
 UPDATE public.storage_delete_queue SET status='succeeded',finished_at=now(),last_reason='manually_resolved',
 resolution_note=p_note,claim_token=NULL,lease_until=NULL,attempt_started_at=NULL WHERE id=p_id;
 PERFORM private.refresh_storage_delete_queue();
 RETURN true;
END $$;
COMMENT ON COLUMN public.storage_delete_queue.status IS 'Current deletion state. Waiting or uncertain items are not proven failures; two confirmed HTTP errors stop automatic retries.';
COMMENT ON COLUMN public.storage_delete_queue.attempt_count IS 'Number of deletion attempts actually started; claiming or waiting does not increment it.';
COMMENT ON COLUMN public.storage_delete_queue.failure_count IS 'Confirmed failed Storage requests, capped at two. Timeouts and interrupted workers do not increment it.';
COMMENT ON COLUMN public.storage_delete_queue.failure_events IS 'Bounded immutable evidence of up to two confirmed HTTP failures; preserved after later success.';
COMMENT ON COLUMN public.storage_delete_queue.uncertain_count IS 'Count of interrupted or unconfirmed attempts, separate from proven failures.';
COMMENT ON COLUMN public.storage_delete_queue.next_attempt_at IS 'Earliest retry time, normally fifteen minutes after a failed or uncertain attempt.';
COMMENT ON COLUMN public.storage_delete_queue.claim_token IS 'Unique ownership token for one lease; stale workers cannot finalize later claims.';
COMMENT ON COLUMN public.storage_delete_queue.lease_until IS 'Expiry of the current worker lease. Expiry alone is not a confirmed deletion failure.';
COMMENT ON COLUMN public.storage_delete_queue.attempt_started_at IS 'Start of the current leased attempt, null for work reserved but not begun.';
COMMENT ON COLUMN public.storage_delete_queue.last_attempt_at IS 'Most recent actual deletion attempt start.';
COMMENT ON COLUMN public.storage_delete_queue.finished_at IS 'Terminal result timestamp; successful and skipped history is retained for thirty days.';
COMMENT ON COLUMN public.storage_delete_queue.object_id IS 'Snapshot of the intended Storage object UUID; deliberately not a foreign key.';
COMMENT ON COLUMN public.storage_delete_queue.object_version IS 'Snapshot of the intended object version. Deletes must name this exact version, never only its path.';
COMMENT ON COLUMN public.storage_delete_queue.last_reason IS 'Closed internal reason code for the latest state transition; no provider response bodies.';
COMMENT ON COLUMN public.storage_delete_queue.resolution_note IS 'Administrator explanation when a completed external deletion is reconciled manually.';
COMMENT ON TABLE public.storage_delete_queue IS 'Durable Storage deletion queue and bounded attempt history. One active item per path; exact object versions protect replacement uploads. Two proven failures feed the existing monitoring central; waiting and uncertainty do not.';
REVOKE ALL ON FUNCTION private.assert_storage_worker(text) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.assert_storage_worker(text) IS 'Requires the service role and the existing Storage worker secret.';
REVOKE ALL ON FUNCTION private.refresh_storage_delete_queue() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.refresh_storage_delete_queue() IS 'Releases expired leases without inventing failures and resolves recovered Storage monitoring cases without invalidating active email claims.';
REVOKE ALL ON FUNCTION public.claim_storage_delete(text) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.claim_storage_delete(text) IS 'Claims one due item with SKIP LOCKED and a fresh two minute lease. Staged inactive until worker activation.';
REVOKE ALL ON FUNCTION public.begin_storage_delete(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.begin_storage_delete(uuid,uuid,text) IS 'Validates ownership, path, references and frozen object identity before counting an actual deletion attempt.';
REVOKE ALL ON FUNCTION public.finish_storage_delete(uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.finish_storage_delete(uuid,uuid,text,text,integer) IS 'Fenced finalization with metadata reconciliation; only confirmed HTTP errors increment the two failure threshold.';
REVOKE ALL ON FUNCTION private.resolve_storage_delete(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.resolve_storage_delete(uuid,text) IS 'Administrator reconciliation after external deletion; refuses a live lease or a still present target and preserves previous failure evidence.';
GRANT EXECUTE ON FUNCTION public.claim_storage_delete(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.begin_storage_delete(uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_storage_delete(uuid,uuid,text,text,integer) TO service_role;
