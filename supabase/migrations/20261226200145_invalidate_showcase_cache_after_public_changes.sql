-- Public changes enqueue an authenticated, after-commit cache purge. This is
-- best-effort: cache availability must never decide whether a business edit saves.
create or replace function private.queue_showcase_cache_purge(p_slugs text[])
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  slugs text[];
  secret text;
  stamp bigint;
  signature text;
  queued text[];
  request_id bigint;
begin
  select array_agg(distinct s collate "C" order by s collate "C") into slugs
  from unnest(p_slugs) s
  where s ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(s) <= 200;
  if coalesce(cardinality(slugs), 0) = 0 then return null; end if;
  -- A weekly schedule writes multiple rows. Queue each slug once per transaction;
  -- this transaction-local marker rolls back together with the pg_net request.
  queued := coalesce(nullif(current_setting('comvaga.showcase_cache_queued_slugs', true), '')::text[], '{}'::text[]);
  select array_agg(s order by s collate "C") into slugs
  from unnest(slugs) s where not (s = any(queued));
  if coalesce(cardinality(slugs), 0) = 0 then return null; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'seo_proxy_secret';
  if secret is null then raise warning 'Showcase cache purge secret unavailable'; return null; end if;
  stamp := floor(extract(epoch from clock_timestamp()))::bigint;
  signature := encode(extensions.hmac(
    convert_to('showcase-cache-v1' || chr(10) || stamp::text || chr(10) || array_to_string(slugs, ','), 'UTF8'),
    convert_to(secret, 'UTF8'), 'sha256'), 'hex');
  request_id := net.http_post(
    url := 'https://comvaga.com.br/api/showcase-cache',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := jsonb_build_object('slugs', slugs, 'timestamp', stamp, 'signature', signature),
    timeout_milliseconds := 5000
  );
  perform set_config('comvaga.showcase_cache_queued_slugs', (queued || slugs)::text, true);
  return request_id;
exception when others then
  raise warning 'Showcase cache purge could not be queued (SQLSTATE %)', sqlstate;
  return null;
end;
$$;
revoke all on function private.queue_showcase_cache_purge(text[]) from public, anon, authenticated, service_role;
comment on function private.queue_showcase_cache_purge(text[]) is
'Queues an HMAC-signed purge of specific showcase HTML cache tags using pg_net after commit. Reuses the server-only SEO secret with a distinct signing purpose. Failure never rejects the original edit; the five-minute CDN TTL remains the fallback. Only administrative code and the private trigger may call it.';

create or replace function private.invalidate_showcase_cache_on_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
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
$$;
revoke all on function private.invalidate_showcase_cache_on_change() from public, anon, authenticated, service_role;
comment on function private.invalidate_showcase_cache_on_change() is
'AFTER-row trigger for all persisted inputs of get_public_business_profile. Queues purges only when public fields change, covers both old and new business contexts, and ignores unrelated writes. pg_net sends only after commit; rolled-back writes enqueue nothing. Time-dependent status still refreshes through the normal cache TTL.';

create trigger businesses_showcase_cache_change
after insert or update or delete on public.businesses for each row
execute function private.invalidate_showcase_cache_on_change('name,slug,about,phone,business_type,instagram,facebook,logo_path,theme,announcement,street,number,neighborhood,city,state,zip_code,complement,meta_title,meta_description');
comment on trigger businesses_showcase_cache_change on public.businesses is 'Purges old and new showcase slugs after committed public business edits, creation, or deletion, including logo updates made by upload-media.';

create trigger professionals_showcase_cache_change
after insert or update or delete on public.professionals for each row
execute function private.invalidate_showcase_cache_on_change('business_id,user_id,name,occupation,years_experience,avatar_path,status,created_at');
comment on trigger professionals_showcase_cache_change on public.professionals is 'Purges affected showcase previews after public team details, membership, or status change, including both businesses when a professional moves.';

create trigger professional_availability_showcase_cache_change
after insert or update or delete on public.professional_availability for each row
execute function private.invalidate_showcase_cache_on_change('professional_id,day_of_week,is_active,start_time,end_time,break_start_time,break_end_time');
comment on trigger professional_availability_showcase_cache_change on public.professional_availability is 'Purges the professional business preview when persisted working days, opening hours, or breaks change; timestamp-only writes are ignored.';

create trigger services_showcase_cache_change
after insert or update or delete on public.services for each row
execute function private.invalidate_showcase_cache_on_change('business_id,professional_id,name,price,offer_price,is_active,deleted_at,deletion_reason');
comment on trigger services_showcase_cache_change on public.services is 'Purges affected showcase previews when public service counts, names, ranking, or visibility change; booking-only duration edits are ignored.';

create trigger reviews_showcase_cache_change
after insert or update or delete on public.reviews for each row
execute function private.invalidate_showcase_cache_on_change('business_id,professional_id,review_type,rating');
comment on trigger reviews_showcase_cache_change on public.reviews is 'Purges business and professional rating previews after rating or association changes; comment-only edits do not affect the current compact preview.';
