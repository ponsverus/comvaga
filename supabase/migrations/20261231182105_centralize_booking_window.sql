-- Centralize the inclusive booking and dashboard projection horizon without changing it.
-- These RPCs and the trigger function already exist with established grants.
DO $$
BEGIN
  IF to_regprocedure('public.check_appointment_not_expired()') IS NULL
    OR to_regprocedure('public.get_booking_slots(uuid,date,integer,integer,text)') IS NULL
    OR to_regprocedure('public.get_dashboard_day_projection(uuid,date,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Booking window migration requires the existing booking and projection functions';
  END IF;
END;
$$;

CREATE FUNCTION private.booking_window_days()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
  SELECT 180;
$function$;

REVOKE ALL ON FUNCTION private.booking_window_days() FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION private.booking_window_days() IS 'Inclusive future booking and dashboard projection horizon in calendar days.';

CREATE OR REPLACE FUNCTION public.check_appointment_not_expired()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_tz text := 'America/Sao_Paulo';
  v_margin interval := interval '5 minutes';
  v_start timestamptz;
begin
  if new.status <> 'scheduled' then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.status = new.status
     and old.date is not distinct from new.date
     and old.start_time is not distinct from new.start_time
     and old.end_time is not distinct from new.end_time
     and old.professional_id is not distinct from new.professional_id
  then
    return new;
  end if;

  if new.date > (now() at time zone v_tz)::date + private.booking_window_days()
     and (tg_op = 'INSERT'
          or old.date is distinct from new.date
          or old.status is distinct from new.status)
  then
    raise exception 'booking_date_outside_window'
      using hint = format('Appointments can be scheduled up to %s days ahead in America/Sao_Paulo.', private.booking_window_days());
  end if;

  v_start := ((new.date + new.start_time)::timestamp) at time zone v_tz;

  if v_start <= now() + v_margin then
    raise exception 'booking_slot_expired'
      using hint = 'The selected time slot has expired. Choose another available time.';
  end if;

  return new;
end;
$function$;

COMMENT ON FUNCTION public.check_appointment_not_expired() IS 'Enforces local booking time limits in America/Sao_Paulo. Rejects expired starts and applies the inclusive booking window defined by private.booking_window_days() to new scheduled appointments, date changes, and transitions to scheduled.';

CREATE OR REPLACE FUNCTION public.get_booking_slots(p_professional_id uuid, p_date date, p_service_minutes integer, p_margin_minutes integer DEFAULT 5, p_mode text DEFAULT 'all'::text)
 RETURNS TABLE(start_time timestamp with time zone, end_time timestamp with time zone, label text, is_heat boolean, is_lightning boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
 SET statement_timeout TO '4s'
AS $function$
declare
  v_prof         record;
  v_tz           text        := 'America/Sao_Paulo';
  v_now          timestamptz := now();
  v_today        date        := (timezone('America/Sao_Paulo', now()))::date;
  v_margin       interval    := make_interval(mins => greatest(0, p_margin_minutes));
  v_buffer       interval    := make_interval(mins => 5);
  v_dur          interval    := make_interval(mins => greatest(5, p_service_minutes));
  v_slot         interval    := v_dur + v_buffer;
  v_shift_start  timestamptz;
  v_shift_end    timestamptz;
  v_break_start  timestamptz;
  v_break_end    timestamptz;
  v_cursor       timestamptz;
  v_cursor_raw   timestamptz;
  v_next         timestamptz;
  v_break_range  tstzrange;
  v_slot_range   tstzrange;
  v_cancel_free  tstzmultirange := '{}'::tstzmultirange;
  v_occ_ranges   tstzrange[];
  v_occ_count    integer;
  v_conflict_end timestamptz;
  v_i            integer;
  v_dow          integer := extract(dow from p_date)::integer;
begin
  perform private.enforce_public_rate_limit(
    'public_slots',
    60,
    60,
    'Too many availability queries in a short time. Wait a minute and try again.'
  );

  if p_professional_id is null or p_date is null then
    return;
  end if;

  if p_date < v_today or p_date > v_today + private.booking_window_days() then
    return;
  end if;

  if p_service_minutes is null or p_service_minutes < 5 then
    raise exception 'invalid_booking_duration';
  end if;
  if p_service_minutes > 1000 then
    raise exception 'booking_duration_limit_exceeded';
  end if;

  p_mode := coalesce(nullif(trim(p_mode), ''), 'all');
  if p_mode not in ('all', 'smart') then
    p_mode := 'all';
  end if;

  select ph.is_active, ph.start_time, ph.end_time, ph.break_start_time, ph.break_end_time
    into v_prof
  from public.professionals p
  join public.professional_availability ph
    on ph.professional_id = p.id
   and ph.day_of_week = v_dow
  where p.id = p_professional_id
    and p.status = 'active';

  if not found or not coalesce(v_prof.is_active, false) then return; end if;

  v_shift_start := ((p_date + v_prof.start_time)::timestamp) at time zone v_tz;
  v_shift_end := ((p_date + v_prof.end_time)::timestamp) at time zone v_tz;

  if v_prof.break_start_time is not null and v_prof.break_end_time is not null then
    v_break_start := ((p_date + v_prof.break_start_time)::timestamp) at time zone v_tz;
    v_break_end   := ((p_date + v_prof.break_end_time)::timestamp) at time zone v_tz;
    v_break_range := tstzrange(v_break_start, v_break_end, '[)');
  else
    v_break_start := null;
    v_break_end := null;
    v_break_range := null;
  end if;

  if p_date = v_today then
    v_cursor_raw := v_now + v_margin;
    v_cursor := to_timestamp(ceil(extract(epoch from v_cursor_raw) / 300.0) * 300);
    v_cursor := greatest(v_shift_start, v_cursor);
  else
    v_cursor := v_shift_start;
  end if;

  select array_agg(
      tstzrange(
        ((a.date + a.start_time)::timestamp at time zone v_tz),
        ((a.date + a.end_time)::timestamp at time zone v_tz),
        '[)'
      ) order by a.start_time
    )
    into v_occ_ranges
    from public.appointments a
   where a.professional_id = p_professional_id
     and a.status = 'scheduled'
     and a.date = p_date;

  if v_occ_ranges is null then v_occ_ranges := array[]::tstzrange[]; end if;
  v_occ_count := array_length(v_occ_ranges, 1);
  if v_occ_count is null then v_occ_count := 0; end if;

  with
  canc as (
    -- Intersect valid ranges; disjoint canceled periods become empty.
    select tstzrange(
             ((a.date + a.start_time)::timestamp at time zone v_tz),
             ((a.date + a.end_time)::timestamp at time zone v_tz),
             '[)'
           ) * tstzrange(v_shift_start, v_shift_end, '[)') as r
      from public.appointments a
     where a.professional_id = p_professional_id
       and a.status like 'canceled%'
       and a.date = p_date
  ),
  canc_ok as (select r from canc where not isempty(r)),
  occ_mr as (
    select coalesce((select range_agg(r)::tstzmultirange from (
       select tstzrange(
                ((a.date + a.start_time)::timestamp at time zone v_tz),
                ((a.date + a.end_time)::timestamp at time zone v_tz),
                '[)'
              ) as r
         from public.appointments a
        where a.professional_id = p_professional_id
          and a.status = 'scheduled'
          and a.date = p_date
    ) x), '{}'::tstzmultirange) as mr
  ),
  break_mr as (
    select case when v_break_range is null then '{}'::tstzmultirange else v_break_range::tstzmultirange end as mr
  )
  select (select coalesce(range_agg(r)::tstzmultirange, '{}'::tstzmultirange) from canc_ok)
         - (select mr from occ_mr)
         - (select mr from break_mr)
    into v_cancel_free;

  while (v_cursor + v_slot) <= v_shift_end loop
    v_next := v_cursor + v_slot;
    v_slot_range := tstzrange(v_cursor, v_next, '[)');

    if v_break_range is not null and v_slot_range && v_break_range then
      if v_cursor < v_break_end then v_cursor := v_break_end; continue; end if;
    end if;

    v_conflict_end := null;
    if v_occ_count > 0 then
      for v_i in 1..v_occ_count loop
        if v_occ_ranges[v_i] && v_slot_range then
          if v_conflict_end is null or upper(v_occ_ranges[v_i]) > v_conflict_end then
            v_conflict_end := upper(v_occ_ranges[v_i]);
          end if;
        end if;
      end loop;
    end if;

    if v_conflict_end is not null then v_cursor := v_conflict_end; continue; end if;

    is_heat := false;
    if v_cursor = v_shift_start then is_heat := true;
    elsif v_next = v_shift_end then is_heat := true;
    elsif v_break_end is not null and v_cursor = v_break_end then is_heat := true;
    else
      for v_i in 1..v_occ_count loop
        if upper(v_occ_ranges[v_i]) = v_cursor or lower(v_occ_ranges[v_i]) = v_next then
          is_heat := true; exit;
        end if;
      end loop;
    end if;

    is_lightning := false;
    if v_cancel_free <> '{}'::tstzmultirange then
      if v_cancel_free @> v_slot_range then is_lightning := true; end if;
    end if;

    if p_mode = 'smart' and not (is_heat or is_lightning) then
      v_cursor := v_next; continue;
    end if;

    start_time := v_cursor;
    end_time := v_next;
    label := to_char(timezone(v_tz, v_cursor), 'HH24:MI');
    return next;
    v_cursor := v_next;
  end loop;
  return;
end;
$function$;

COMMENT ON FUNCTION public.get_booking_slots(p_professional_id uuid, p_date date, p_service_minutes integer, p_margin_minutes integer, p_mode text) IS 'Lists candidate slots in America/Sao_Paulo for an active professional on a working day up to the future limit defined by private.booking_window_days(). Includes a five-minute buffer after the service and excludes breaks and scheduled appointments. Smart mode keeps only slots flagged by the scheduling heuristics.';

CREATE OR REPLACE FUNCTION public.get_dashboard_day_projection(p_business_id uuid, p_date date, p_professional_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private'
 SET statement_timeout TO '5s'
AS $function$
DECLARE
  v_is_owner boolean;
  v_professional_id uuid;
  v_today date;
BEGIN
  SELECT a.is_owner, a.actor_professional_id
  INTO v_is_owner, v_professional_id
  FROM private.get_dashboard_actor_scope(p_business_id) a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  IF v_is_owner THEN
    v_professional_id := p_professional_id;
    IF v_professional_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.professionals p
      WHERE p.id = v_professional_id AND p.business_id = p_business_id
    ) THEN
      RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
    END IF;
  ELSIF p_professional_id IS DISTINCT FROM v_professional_id THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;

  v_today := (private.now_sp_payload('db') ->> 'date')::date;
  IF p_date IS NULL OR NOT isfinite(p_date) OR p_date < v_today OR p_date > v_today + private.booking_window_days() THEN
    RAISE EXCEPTION 'invalid_projection_date' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'date', p_date,
    'day_schedule', private.get_day_schedule_core(p_business_id, p_date, v_professional_id),
    'projected_revenue_metrics', private.get_projected_revenue_core(p_business_id, p_date, v_professional_id)
  );
END;
$function$;

COMMENT ON FUNCTION public.get_dashboard_day_projection(p_business_id uuid, p_date date, p_professional_id uuid) IS 'Returns schedule capacity and projected revenue together for a selected date from today through the future limit defined by private.booking_window_days() in America/Sao_Paulo. Enforces business membership and limits partners to their own professional scope.';
