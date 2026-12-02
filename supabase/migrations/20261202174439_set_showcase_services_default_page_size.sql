CREATE OR REPLACE FUNCTION public.get_showcase_services_initial_pages(p_business_id uuid, p_professional_ids uuid[], p_limit integer DEFAULT 6)
 RETURNS TABLE(id uuid, business_id uuid, professional_id uuid, name text, duration_minutes integer, price numeric, offer_price numeric, effective_price numeric, is_active boolean, total_count bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
 SET statement_timeout TO '4s'
AS $function$
begin
  perform private.enforce_public_rate_limit(
    'public_vitrine',
    120,
    60,
    'Too many requests in a short time. Wait a minute and try again.'
  );

  return query
  with requested_professionals as (
    select distinct unnest(coalesce(p_professional_ids, array[]::uuid[])) as id
  ),
  scoped as (
    select
      e.id,
      e.business_id,
      e.professional_id,
      e.name,
      e.duration_minutes,
      e.price,
      e.offer_price,
      case
        when e.offer_price is not null
          and e.offer_price > 0
          and e.offer_price < e.price
        then e.offer_price
        else e.price
      end as effective_price,
      e.is_active,
      count(*) over (partition by e.professional_id) as total_count,
      row_number() over (
        partition by e.professional_id
        order by
          case
            when e.offer_price is not null
              and e.offer_price > 0
              and e.offer_price < e.price
            then e.offer_price
            else e.price
          end desc,
          e.name asc,
          e.id asc
      ) as rn
    from public.services e
    join public.professionals p on p.id = e.professional_id
    join requested_professionals rp on rp.id = e.professional_id
    where e.business_id = p_business_id
      and e.is_active = true
      and e.deleted_at is null
      and e.deletion_reason is null
      and p.business_id = p_business_id
      and p.status = 'active'::public.professional_status
      and p.user_id is not null
  )
  select
    s.id,
    s.business_id,
    s.professional_id,
    s.name,
    s.duration_minutes,
    s.price,
    s.offer_price,
    s.effective_price,
    s.is_active,
    s.total_count
  from scoped s
  where s.rn <= least(greatest(coalesce(p_limit, 6), 1), 50)
  order by s.professional_id, s.rn;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_showcase_services_page(p_professional_id uuid, p_limit integer DEFAULT 6, p_cursor_effective_price numeric DEFAULT NULL::numeric, p_cursor_name text DEFAULT NULL::text, p_cursor_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, business_id uuid, professional_id uuid, name text, duration_minutes integer, price numeric, offer_price numeric, effective_price numeric, is_active boolean, total_count bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
 SET statement_timeout TO '4s'
AS $function$
begin
  perform private.enforce_public_rate_limit(
    'public_vitrine',
    120,
    60,
    'Too many requests in a short time. Wait a minute and try again.'
  );

  return query
  with scoped as (
    select
      e.id,
      e.business_id,
      e.professional_id,
      e.name,
      e.duration_minutes,
      e.price,
      e.offer_price,
      case
        when e.offer_price is not null
          and e.offer_price > 0
          and e.offer_price < e.price
        then e.offer_price
        else e.price
      end as effective_price,
      e.is_active
    from public.services e
    join public.professionals p on p.id = e.professional_id
    where e.professional_id = p_professional_id
      and e.is_active = true
      and e.deleted_at is null
      and e.deletion_reason is null
      and p.status = 'active'::public.professional_status
      and p.user_id is not null
  ), counted as (
    select s.*, count(*) over () as total_count
    from scoped s
  )
  select
    c.id,
    c.business_id,
    c.professional_id,
    c.name,
    c.duration_minutes,
    c.price,
    c.offer_price,
    c.effective_price,
    c.is_active,
    c.total_count
  from counted c
  where (
    p_cursor_id is null
    or c.effective_price < p_cursor_effective_price
    or (c.effective_price = p_cursor_effective_price and c.name > p_cursor_name)
    or (c.effective_price = p_cursor_effective_price and c.name = p_cursor_name and c.id > p_cursor_id)
  )
  order by c.effective_price desc, c.name asc, c.id asc
  limit least(greatest(coalesce(p_limit, 6), 1), 50);
end;
$function$;
