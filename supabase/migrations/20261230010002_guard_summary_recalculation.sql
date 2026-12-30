CREATE OR REPLACE FUNCTION private.trg_refresh_appointment_summaries()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare
  v_key record;
begin
  -- A reminder flag, audit timestamp or unrelated field cannot change these aggregates.
  if tg_op = 'UPDATE' and
    (old.business_id,old.professional_id,old.date,old.status,old.final_price)
      is not distinct from
    (new.business_id,new.professional_id,new.date,new.status,new.final_price) then
    return new;
  end if;
  for v_key in
    select business_id, professional_id, date
    from (
      select distinct business_id, professional_id, date
      from (
        select old.business_id, old.professional_id, old.date
        where tg_op in ('UPDATE', 'DELETE')
        union all
        select new.business_id, new.professional_id, new.date
        where tg_op in ('INSERT', 'UPDATE')
      ) raw_keys
      where business_id is not null
        and professional_id is not null
        and date is not null
    ) keys
    order by business_id::text, professional_id::text, date
  loop
    perform private.refresh_appointment_summaries_key(v_key.business_id, v_key.professional_id, v_key.date);
  end loop;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$
;
COMMENT ON FUNCTION private.trg_refresh_appointment_summaries() IS 'Recomputes only affected business/professional/day aggregates when identity, day, status or final price changes. Unrelated updates return immediately. Meaningful changes retain synchronous transactional refresh and sorted advisory-lock order.';
