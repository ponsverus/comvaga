-- Immutable object names identify image versions; existing fixed-path logos remain valid.
CREATE OR REPLACE FUNCTION public.queue_business_logo_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old_path text;
  v_new_path text;
begin
  if old.logo_path is not null then
    v_old_path := pg_catalog.regexp_replace(old.logo_path, '^logos/', '');
    v_new_path := pg_catalog.regexp_replace(coalesce(new.logo_path, ''), '^logos/', '');
    if v_old_path is distinct from v_new_path
       and old.id is not null
       and pg_catalog.starts_with(v_old_path, old.id::text || '/')
       and pg_catalog.strpos(v_old_path, '..') = 0 then
      insert into public.storage_delete_queue (bucket, path, next_attempt_at)
      values ('logos', v_old_path, now() + interval '10 minutes')
      ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;
    end if;
  end if;
  return new;
end;
$function$

;
COMMENT ON FUNCTION public.queue_business_logo_update() IS
 'Queue the previous owned logo when its normalized path changes. Delay deletion by ten minutes to cover the five-minute public-preview cache and requests in flight; the existing worker still checks references and exact object identity.';
CREATE OR REPLACE FUNCTION private.is_business_logo_path(p_path text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT p_path IS NOT NULL AND p_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/logo(-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?[.]webp$';
$$;
REVOKE ALL ON FUNCTION private.is_business_logo_path(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.is_business_logo_path(text) TO authenticated,service_role;
COMMENT ON FUNCTION private.is_business_logo_path(text) IS
 'Pure format check for raw business-owned logo paths: legacy logo.webp or logo-UUID.webp. Does not grant ownership or read any table. Used by the column constraint and deletion guards.';
ALTER TABLE public.businesses DROP CONSTRAINT businesses_logo_path_owner_format_check;
ALTER TABLE public.businesses ADD CONSTRAINT businesses_logo_path_owner_format_check CHECK (
 logo_path IS NULL OR (
  private.is_business_logo_path(regexp_replace(logo_path,'^logos/',''))
  AND split_part(regexp_replace(logo_path,'^logos/',''),'/',1)=id::text
 ));
COMMENT ON CONSTRAINT businesses_logo_path_owner_format_check ON public.businesses IS
 'Logo path must stay under this business UUID and use the legacy fixed name or a unique UUID version; an optional logos/ prefix remains supported.';
COMMENT ON COLUMN public.businesses.logo_path IS
 'Optional logo object path scoped to this business ID: legacy logo.webp or immutable logo-UUID.webp, with an optional logos/ prefix. New uploads use unique names so path changes invalidate the showcase cache; replacements and business removal queue prior objects for safe deletion.';

CREATE OR REPLACE FUNCTION public.enqueue_owned_orphan_storage_delete(p_bucket text, p_path text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_path text := pg_catalog.btrim(coalesce(p_path, ''));
  v_business_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if pg_catalog.length(v_path) > 128 then
    raise exception 'invalid_storage_delete_path';
  end if;

  if p_bucket = 'avatars' then
    if v_path !~ ('^' || v_uid::text || '/avatar-[0-9]+[.]webp$') then
      raise exception 'invalid_storage_delete_path';
    end if;
    if exists (
      select 1 from public.clients c
      where c.avatar_path in (v_path, 'avatars/' || v_path)
    ) then
      return;
    end if;
  elsif p_bucket = 'logos' then
    if NOT private.is_business_logo_path(v_path) then
      raise exception 'invalid_storage_delete_path';
    end if;
    v_business_id := pg_catalog.split_part(v_path, '/', 1)::uuid;
    if not exists (
      select 1 from public.businesses n
      where n.id = v_business_id and n.owner_id = v_uid
    ) then
      raise exception 'access_denied';
    end if;
    if exists (
      select 1 from public.businesses n
      where n.logo_path in (v_path, 'logos/' || v_path)
    ) then
      return;
    end if;
  else
    raise exception 'invalid_storage_delete_bucket';
  end if;

  insert into public.storage_delete_queue (bucket, path)
  values (p_bucket, v_path)
  ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.begin_storage_delete(p_id uuid, p_claim uuid, p_secret text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE q public.storage_delete_queue; why text;
BEGIN
 PERFORM private.assert_storage_worker(p_secret);
 SELECT * INTO q FROM public.storage_delete_queue WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR q.status<>'processing' OR q.claim_token IS DISTINCT FROM p_claim
  OR q.lease_until<=now() OR q.attempt_started_at IS NOT NULL THEN RETURN NULL; END IF;
 IF NOT ((q.bucket='logos' AND private.is_business_logo_path(q.path))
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
END $function$
;

COMMENT ON FUNCTION public.enqueue_owned_orphan_storage_delete(text,text) IS
 'Queue unused avatar or legacy/versioned logo objects after an interrupted publication. Requires the authenticated owner and preserves referenced files.';
COMMENT ON FUNCTION public.begin_storage_delete(uuid,uuid,text) IS
 'Begin a claimed deletion only for a validated path and the exact frozen object identity. Supports legacy/versioned logos; preserves referenced or replaced objects.';
