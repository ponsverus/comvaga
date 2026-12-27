-- Remove only the redundant standalone field from the public profile response.
-- The stored neighborhood and p_neighborhood address input remain unchanged.
CREATE OR REPLACE FUNCTION public.get_public_business_profile(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '4s'
AS $function$
declare
  result jsonb;
begin
  perform private.enforce_public_rate_limit('public_seo', 120, 60, 'Too many requests in a short time. Wait a minute and try again.');
  select jsonb_build_object(
    'id', n.id, 'name', n.name, 'slug', n.slug, 'about', n.about,
    'phone', n.phone, 'business_type', n.business_type, 'instagram', n.instagram,
    'facebook', n.facebook, 'logo_path', n.logo_path, 'theme', n.theme,
    'announcement', n.announcement,
    'formatted_address', public.business_formatted_address(
      p_street => n.street, p_number => n.number, p_neighborhood => n.neighborhood,
      p_city => n.city, p_state => n.state, p_zip_code => n.zip_code, p_complement => n.complement
    ),
    'city', n.city, 'state', n.state,
    'street', n.street, 'number', n.number,
    'complement', n.complement,
    'zip_code', n.zip_code,
    'business_group', public.business_type_group(n.business_type),
    'meta_title', n.meta_title, 'meta_description', n.meta_description,
    'preview_today_dow', extract(dow from (now() at time zone 'America/Sao_Paulo'))::integer,
    'preview_rating', preview.rating,
    'professional_ratings', preview.professional_ratings,
    'preview_professionals', preview.professionals,
    'seo_services', coalesce((
      select jsonb_agg(jsonb_build_object('name', s.name, 'is_active', true) order by s.effective_price desc, s.name, s.id)
      from (
        select e.id, e.name,
          case when e.offer_price > 0 and e.offer_price < e.price then e.offer_price else e.price end as effective_price
        from public.services e
        join public.professionals p on p.id = e.professional_id and p.business_id = n.id
        where e.business_id = n.id and e.is_active = true
          and e.deleted_at is null and e.deletion_reason is null
          and p.status = 'active'::public.professional_status and p.user_id is not null
        order by effective_price desc, e.name, e.id
        limit 3
      ) s
    ), '[]'::jsonb)
  ) into result
  from public.businesses n
  left join lateral (
    with review_totals as materialized (
      select d.review_type, d.professional_id, round(avg(d.rating), 1) as rating, count(*) as total
      from public.reviews d
      where d.business_id = n.id or d.professional_id in (
        select pr.id from public.professionals pr where pr.business_id = n.id
      )
      group by d.review_type, d.professional_id
    ),
    visible_professionals as (
      select p.id, p.name, p.occupation, p.years_experience, p.avatar_path, p.status, p.created_at
      from public.professionals p
      where p.business_id = n.id and p.status = 'active'::public.professional_status and p.user_id is not null
      order by p.created_at asc
      limit 3
    )
    select
      (select d.rating from review_totals d where d.review_type = 'business' and d.professional_id is null) as rating,
      coalesce((
        select jsonb_agg(jsonb_build_object('id', p.id, 'rating', d.rating, 'count', d.total) order by p.id)
        from review_totals d
        join public.professionals p on p.id = d.professional_id and p.business_id = n.id
        where d.review_type = 'professional' and p.status = 'active'::public.professional_status and p.user_id is not null
      ), '[]'::jsonb) as professional_ratings,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', p.id, 'name', p.name, 'occupation', p.occupation,
          'years_experience', p.years_experience, 'avatar_path', p.avatar_path,
          'status_key', ss.status_key,
          'availability', coalesce((
            select jsonb_agg(jsonb_build_object(
              'day_of_week', ph.day_of_week, 'is_active', ph.is_active,
              'start_time', to_char(ph.start_time, 'HH24:MI'),
              'end_time', to_char(ph.end_time, 'HH24:MI'),
              'break_start_time', to_char(ph.break_start_time, 'HH24:MI'),
              'break_end_time', to_char(ph.break_end_time, 'HH24:MI')
            ) order by ph.day_of_week)
            from public.professional_availability ph where ph.professional_id = p.id
          ), '[]'::jsonb),
          'total_services', (
            select count(*) from public.services e
            where e.business_id = n.id and e.professional_id = p.id and e.is_active = true
              and e.deleted_at is null and e.deletion_reason is null
          ),
          'rating', (select d.rating from review_totals d where d.review_type = 'professional' and d.professional_id = p.id)
        ) order by p.created_at asc)
        from visible_professionals p
        left join public.professional_availability today
          on today.professional_id = p.id
          and today.day_of_week = extract(dow from (now() at time zone 'America/Sao_Paulo'))::integer
        left join lateral private.professional_break_status_snapshot(
          p.status, coalesce(today.is_active, false), today.start_time, today.end_time,
          today.break_start_time, today.break_end_time,
          (extract(hour from (now() at time zone 'America/Sao_Paulo'))::integer * 60)
            + extract(minute from (now() at time zone 'America/Sao_Paulo'))::integer
        ) ss on true
      ), '[]'::jsonb) as professionals
  ) preview on true
  where n.slug = lower(trim(coalesce(p_slug, '')))
    and lower(trim(coalesce(p_slug, ''))) ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  limit 1;
  return result;
end;
$function$

