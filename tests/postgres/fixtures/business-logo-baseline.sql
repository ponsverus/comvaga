-- Deployed pre-change functions for the isolated versioned-logo regression.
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
      insert into public.storage_delete_queue (bucket, path)
      values ('logos', v_old_path)
      ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;
    end if;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.queue_business_storage_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old_path text;
  v_target_path text;
begin
  v_old_path := nullif(pg_catalog.regexp_replace(coalesce(old.logo_path, ''), '^logos/', ''), '');
  if v_old_path is not null
     and old.id is not null
     and pg_catalog.starts_with(v_old_path, old.id::text || '/')
     and pg_catalog.strpos(v_old_path, '..') = 0 then
    v_target_path := v_old_path;
  else
    v_target_path := old.id::text || '/logo.webp';
  end if;

  insert into public.storage_delete_queue (bucket, path)
  values ('logos', v_target_path)
  ON CONFLICT (bucket,path) WHERE status IN ('pending','processing','uncertain','failed') DO NOTHING;

  return old;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.invalidate_showcase_cache_on_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  before_row jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}'::jsonb end;
  after_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}'::jsonb end;
  fields text[] := string_to_array(tg_argv[0], ',');
  before_public jsonb;
  after_public jsonb;
  slugs text[];
  business_ids uuid[];
  professional_ids uuid[];
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(key, value) into before_public from jsonb_each(before_row) where key = any(fields);
    select jsonb_object_agg(key, value) into after_public from jsonb_each(after_row) where key = any(fields);
    if before_public is not distinct from after_public then return null; end if;
  end if;
  if tg_table_name = 'businesses' then
    -- Include the old slug: renaming or deleting must also remove its cached HTML.
    slugs := array[before_row->>'slug', after_row->>'slug'];
  else
    business_ids := array[(before_row->>'business_id')::uuid, (after_row->>'business_id')::uuid];
    professional_ids := array[(before_row->>'professional_id')::uuid, (after_row->>'professional_id')::uuid];
    -- Availability has no business_id. A professional review may also affect
    -- the professional's current business after a historical business change.
    select array_agg(b.slug) into slugs from public.businesses b
    where b.id = any(business_ids) or b.id in (
      select p.business_id from public.professionals p where p.id = any(professional_ids)
    );
  end if;
  perform private.queue_showcase_cache_purge(slugs);
  return null;
exception when others then
  raise warning 'Showcase cache change notification failed (SQLSTATE %)', sqlstate;
  return null;
end;
$function$
;
ALTER TABLE public.businesses ADD CONSTRAINT businesses_logo_path_owner_format_check CHECK (logo_path IS NULL OR logo_path ~ ('^(logos/)?'||id::text||'/logo[.]webp$'));
