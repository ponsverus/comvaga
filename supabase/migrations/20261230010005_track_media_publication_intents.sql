CREATE TABLE private.media_publication_intents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bucket text NOT NULL CHECK(bucket IN ('avatars','logos')),
 path text NOT NULL CHECK(length(path)<=128),
 target_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 expected_path text,
 status text NOT NULL DEFAULT 'uploading' CHECK(status IN ('uploading','abandoned','published','cleanup_queued','discarded')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
 next_check_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
 finished_at timestamptz,
 UNIQUE(bucket,path)
);
ALTER TABLE private.media_publication_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.media_publication_intents FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE private.media_publication_intents IS 'Durable logo/avatar upload intent recorded before Storage upload. Supports cleanup of interrupted publication only; never republishes automatically. The last valid target image remains unchanged on failure.';
COMMENT ON COLUMN private.media_publication_intents.id IS 'Random identity used to fence publication, abandonment and cleanup of one unique upload path.';
COMMENT ON COLUMN private.media_publication_intents.bucket IS 'Allowed image family, avatars or logos. Gallery reservations retain their separate quota/publication model.';
COMMENT ON COLUMN private.media_publication_intents.path IS 'Unique immutable Storage object path for this attempt; retries do not overwrite an existing image.';
COMMENT ON COLUMN private.media_publication_intents.target_id IS 'Business ID for logos or user ID for client avatars. The bucket defines its meaning.';
COMMENT ON COLUMN private.media_publication_intents.actor_id IS 'Actor authorized at reservation; ownership/active-client membership is checked again at publication.';
COMMENT ON COLUMN private.media_publication_intents.expected_path IS 'Previously published path used for optimistic concurrency. A late upload cannot overwrite a newer target image.';
COMMENT ON COLUMN private.media_publication_intents.status IS 'Publication or cleanup lifecycle. Abandoned work stays observable until an object is queued or confirmed absent after the grace period.';
COMMENT ON COLUMN private.media_publication_intents.created_at IS 'Beginning of this upload attempt and its absence-confirmation grace period.';
COMMENT ON COLUMN private.media_publication_intents.expires_at IS 'Publication lease expiry. Publication is refused after this deadline.';
COMMENT ON COLUMN private.media_publication_intents.next_check_at IS 'Indexed time for the existing Storage dispatcher to reconcile abandoned work fairly.';
COMMENT ON COLUMN private.media_publication_intents.finished_at IS 'Terminal lifecycle timestamp used by the bounded 30-day retention cleanup.';
CREATE INDEX media_publication_due_idx ON private.media_publication_intents(next_check_at,id) WHERE status IN ('uploading','abandoned');
CREATE INDEX media_publication_retention_idx ON private.media_publication_intents(finished_at) WHERE status IN ('published','cleanup_queued','discarded');
COMMENT ON INDEX private.media_publication_due_idx IS 'Selects abandoned/expired upload work without scanning completed upload history.';
COMMENT ON INDEX private.media_publication_retention_idx IS 'Bounds retention deletion of terminal upload intent records.';

CREATE FUNCTION public.reserve_media_publication(p_actor uuid,p_bucket text,p_target uuid,p_path text) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='5s' AS $$
DECLARE previous text; intent uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 IF p_actor IS NULL OR p_target IS NULL OR length(p_path)>128 OR split_part(p_path,'/',1)<>p_target::text THEN RAISE EXCEPTION 'invalid_media_target'; END IF;
 IF p_bucket='avatars' THEN
  IF p_actor<>p_target OR p_path !~ ('^'||p_target::text||'/avatar-[0-9]+[.]webp$') THEN RAISE EXCEPTION 'invalid_media_target'; END IF;
  SELECT avatar_path INTO previous FROM public.clients WHERE user_id=p_actor AND status='active';
 ELSE
  IF p_bucket<>'logos' OR NOT private.is_business_logo_path(p_path) THEN RAISE EXCEPTION 'invalid_media_target'; END IF;
  SELECT logo_path INTO previous FROM public.businesses WHERE id=p_target AND owner_id=p_actor;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'media_target_missing'; END IF;
 INSERT INTO private.media_publication_intents(bucket,path,target_id,actor_id,expected_path)
 VALUES(p_bucket,p_path,p_target,p_actor,previous) ON CONFLICT(bucket,path) DO NOTHING RETURNING id INTO intent;
 IF intent IS NULL THEN SELECT id INTO intent FROM private.media_publication_intents WHERE bucket=p_bucket AND path=p_path AND actor_id=p_actor AND target_id=p_target; END IF;
 IF intent IS NULL THEN RAISE EXCEPTION 'media_intent_conflict'; END IF;
 RETURN intent;
END $$;
REVOKE ALL ON FUNCTION public.reserve_media_publication(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_media_publication(uuid,text,uuid,text) TO service_role;
COMMENT ON FUNCTION public.reserve_media_publication(uuid,text,uuid,text) IS 'Authorizes and persists one unique logo/avatar upload before bytes are sent. Repeating the same attempt returns its identity rather than creating another intent.';

CREATE FUNCTION public.publish_media_publication(p_id uuid,p_actor uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='5s' AS $$
DECLARE i private.media_publication_intents; changed integer;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 SELECT * INTO i FROM private.media_publication_intents WHERE id=p_id AND actor_id=p_actor FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF i.status='published' THEN RETURN true; END IF;
 IF i.status<>'uploading' OR i.expires_at<=clock_timestamp() THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id=i.bucket AND name=i.path) THEN RETURN false; END IF;
 IF i.bucket='avatars' THEN
  UPDATE public.clients SET avatar_path=i.path WHERE user_id=i.target_id AND user_id=p_actor AND status='active' AND avatar_path IS NOT DISTINCT FROM i.expected_path;
 ELSE
  UPDATE public.businesses SET logo_path=i.path WHERE id=i.target_id AND owner_id=p_actor AND logo_path IS NOT DISTINCT FROM i.expected_path;
 END IF;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed=0 THEN RETURN false; END IF;
 UPDATE private.media_publication_intents SET status='published',finished_at=clock_timestamp() WHERE id=i.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.publish_media_publication(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.publish_media_publication(uuid,uuid) TO service_role;
COMMENT ON FUNCTION public.publish_media_publication(uuid,uuid) IS 'Atomically publishes an uploaded object and finalizes its intent. Rechecks permissions, lease, object existence and expected old path; a failed or late attempt never removes a valid image.';

CREATE FUNCTION public.abandon_media_publication(p_id uuid,p_actor uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='5s' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 UPDATE private.media_publication_intents SET status='abandoned'
 WHERE id=p_id AND actor_id=p_actor AND status='uploading';
END $$;
REVOKE ALL ON FUNCTION public.abandon_media_publication(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.abandon_media_publication(uuid,uuid) TO service_role;
COMMENT ON FUNCTION public.abandon_media_publication(uuid,uuid) IS 'Marks a failed unpublished attempt for the existing cleanup worker. An uncertain but committed publication is never undone.';

CREATE FUNCTION private.expire_media_publications() RETURNS integer LANGUAGE plpgsql SET search_path='' AS $$
DECLARE i private.media_publication_intents; n integer:=0;
BEGIN
 FOR i IN SELECT * FROM private.media_publication_intents WHERE status IN ('uploading','abandoned') AND next_check_at<=clock_timestamp()
 ORDER BY next_check_at,id LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
  IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id=i.bucket AND name=i.path) THEN
   INSERT INTO public.storage_delete_queue(bucket,path) VALUES(i.bucket,i.path)
    ON CONFLICT(bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;
   UPDATE private.media_publication_intents SET status='cleanup_queued',finished_at=clock_timestamp() WHERE id=i.id;
  ELSIF i.created_at<clock_timestamp()-interval '24 hours' THEN
   UPDATE private.media_publication_intents SET status='discarded',finished_at=clock_timestamp() WHERE id=i.id;
  ELSE
   -- Absence immediately after a network failure is not proof that a late upload can never arrive.
   UPDATE private.media_publication_intents SET status='abandoned',next_check_at=clock_timestamp()+interval '15 minutes' WHERE id=i.id;
  END IF;
  n:=n+1;
 END LOOP;
 DELETE FROM private.media_publication_intents WHERE id IN (SELECT id FROM private.media_publication_intents
 WHERE status IN ('published','cleanup_queued','discarded') AND finished_at<clock_timestamp()-interval '30 days' ORDER BY finished_at LIMIT 200 FOR UPDATE SKIP LOCKED);
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION private.expire_media_publications() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.expire_media_publications() IS 'Existing Storage-dispatch preparation: reconciles at most 100 expired image intents, queues actual orphan objects, retries inconclusive absence fairly, and prunes at most 200 terminal records after 30 days. Never publishes or directly deletes Storage objects.';
CREATE OR REPLACE FUNCTION public.fn_cron_process_storage_delete()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '10s'
AS $function$
DECLARE token text; target text; run_id uuid:=gen_random_uuid(); request_id bigint;
BEGIN
 PERFORM private.expire_media_publications();
 IF NOT EXISTS(SELECT 1 FROM public.storage_delete_queue WHERE (status IN ('pending','uncertain') AND next_attempt_at<=clock_timestamp()) OR (status='processing' AND lease_until<=clock_timestamp())) THEN RETURN; END IF;
 SELECT decrypted_secret INTO token FROM vault.decrypted_secrets WHERE name='STORAGE_CRON_SECRET' LIMIT 1;
 SELECT decrypted_secret INTO target FROM vault.decrypted_secrets WHERE name='SUPABASE_PROJECT_URL' LIMIT 1;
 IF coalesce(token,'')='' THEN RAISE EXCEPTION 'storage_cron_secret_missing'; END IF;
 IF coalesce(target,'')='' THEN RAISE EXCEPTION 'supabase_project_url_missing'; END IF;
 request_id:=net.http_post(url:=rtrim(target,'/')||'/functions/v1/process-storage-delete-queue',
  headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||token),
  body:=jsonb_build_object('storage_worker_run_id',run_id),timeout_milliseconds:=120000);
 IF request_id IS NULL THEN RAISE EXCEPTION 'storage_dispatch_request_id_missing'; END IF;
 INSERT INTO private.storage_worker_runs(id,source,net_request_id) VALUES(run_id,'dispatch',request_id);
END $function$
;
