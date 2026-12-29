-- Reject impossible client batches before acquiring scheduling locks. Existing per-minute trigger remains authoritative.
CREATE OR REPLACE FUNCTION public.create_multiple_bookings(p_business_id uuid, p_professional_id uuid, p_service_ids uuid[], p_date date, p_start_time time without time zone)
 RETURNS TABLE(sort_order integer, appointment_id uuid, service_id uuid, start_time time without time zone, end_time time without time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '5s'
AS $function$
declare
  v_user_id uuid;
  v_client_id uuid;
  v_service_id uuid;
  v_idx integer;
  v_total integer;
  v_duration_min integer;
  v_final_price numeric;
  v_cur_start timestamp := p_date + p_start_time;
  v_total_end timestamp;
  v_cur_end timestamp;
  v_cur_end_time time;
  v_id uuid;
  v_prof record;
  v_dow integer := extract(dow from p_date)::integer;
  v_acc_dur integer := 0;
begin
  v_user_id := auth.uid();
  if v_user_id is null then raise exception 'not_authenticated' using hint = 'Please sign in to book.'; end if;
  if not public.is_client() then raise exception 'not_client' using hint = 'Only clients can create appointments.'; end if;

  select c.id into v_client_id from public.clients c where c.user_id = v_user_id and c.status = 'active' limit 1;
  if v_client_id is null then raise exception 'invalid_client'; end if;

  v_total := coalesce(array_length(p_service_ids, 1), 0);
  if v_total = 0 then raise exception 'empty_services' using hint = 'Select at least one service.'; end if;
  if v_total > 10 then raise exception 'booking_item_limit_exceeded'; end if;

  -- Keep one lock order: professional, working day, then services.
  -- Shared locks preserve validation inputs until the booking transaction ends.
  perform 1
  from public.professionals p
  where p.id = p_professional_id and p.business_id = p_business_id
  for share of p;

  perform 1
  from public.professional_availability ph
  where ph.professional_id = p_professional_id and ph.day_of_week = v_dow
  for share of ph;

  -- Lock the complete selection in ID order, keeping the requested booking order below.
  perform e.id
  from public.services e
  where e.id = any(p_service_ids)
    and e.business_id = p_business_id
    and e.professional_id = p_professional_id
  order by e.id
  for share of e;

  select p.status, ph.is_active, ph.start_time, ph.end_time
    into v_prof
  from public.professionals p
  join public.professional_availability ph on ph.professional_id = p.id and ph.day_of_week = v_dow
  where p.id = p_professional_id and p.business_id = p_business_id;

  if v_prof.status is null or v_prof.status <> 'active' then raise exception 'professional_inactive' using hint = 'This professional is not available for bookings.'; end if;
  if not coalesce(v_prof.is_active, false) then raise exception 'day_off_schedule' using hint = 'The professional does not work on this day of the week.'; end if;
  if p_start_time < v_prof.start_time then raise exception 'slot_outside_working_hours' using hint = 'The requested time is outside the professional working hours.'; end if;

  for v_idx in 1..v_total loop
    select e.duration_minutes into v_duration_min
    from public.services e
    where e.id = p_service_ids[v_idx]
      and e.is_active = true
      and e.business_id = p_business_id
      and e.professional_id = p_professional_id;
    if v_duration_min is null then raise exception 'invalid_service' using hint = 'One of the selected services does not belong to the professional or is inactive.'; end if;
    if v_duration_min < 5 or v_duration_min > 1000 then raise exception 'invalid_booking_duration'; end if;
    v_acc_dur := v_acc_dur + v_duration_min;
    if v_acc_dur > 1000 then raise exception 'booking_duration_limit_exceeded'; end if;
  end loop;

  v_total_end := p_date + p_start_time + make_interval(mins => v_acc_dur + 5);
  if v_total_end > p_date + v_prof.end_time then raise exception 'slot_outside_working_hours' using hint = 'The selected services exceed the professional closing time.'; end if;

  for v_idx in 1..v_total loop
    v_service_id := p_service_ids[v_idx];
    select
      e.duration_minutes,
      case
        when e.offer_price is not null
         and e.offer_price > 0
         and e.offer_price < e.price
        then e.offer_price
        else e.price
      end
    into v_duration_min, v_final_price
    from public.services e
    where e.id = v_service_id
      and e.is_active = true
      and e.business_id = p_business_id
      and e.professional_id = p_professional_id;
    v_cur_end := v_cur_start + make_interval(mins => v_duration_min + case when v_idx = v_total then 5 else 0 end);
    v_cur_end_time := case when v_cur_end::date > p_date then time '24:00' else v_cur_end::time end;
    insert into public.appointments (business_id, professional_id, client_id, service_id, date, start_time, end_time, status, created_by_type, created_by_user_id, final_price)
    values (p_business_id, p_professional_id, v_client_id, v_service_id, p_date, v_cur_start::time, v_cur_end_time, 'scheduled', 'client', v_user_id, v_final_price)
    returning id into v_id;
    sort_order := v_idx; appointment_id := v_id; service_id := v_service_id; start_time := v_cur_start::time; end_time := v_cur_end_time; return next;
    v_cur_start := v_cur_end;
  end loop;
end;
$function$
;
