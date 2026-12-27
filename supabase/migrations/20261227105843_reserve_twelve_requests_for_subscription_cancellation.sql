-- Budget for up to 5 charge pages, 1 cancellation, 1 state lookup,
-- and 5 deleted-subscription pages when the cancellation outcome is uncertain.
CREATE OR REPLACE FUNCTION public.reserve_owner_asaas_action(p_actor uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := clock_timestamp();
  v_minute timestamptz := date_trunc('minute', v_now);
  v_owner_action text;
  v_pool_action text;
  v_cost integer;
  v_owner_12h_limit integer;
  v_pool_12h_limit integer;
  v_pool_minute_limit integer;
  v_owner_minute_count integer;
  v_owner_12h_count integer;
  v_pool_minute_count integer;
  v_pool_12h_count integer;
  v_first_owner timestamptz;
  v_first_pool timestamptz;
  v_retry integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise insufficient_privilege using message = 'service_role_required';
  end if;
  if p_actor is null then
    raise invalid_parameter_value using message = 'billing_actor_required';
  end if;

  case p_action
    when 'recover' then
      v_cost := 55; v_owner_12h_limit := 12;
      v_pool_action := 'billing:pool:recover';
      v_pool_12h_limit := 2200; v_pool_minute_limit := 165;
    when 'reactivate' then
      v_cost := 61; v_owner_12h_limit := 12;
      v_pool_action := 'billing:pool:reactivate';
      v_pool_12h_limit := 3050; v_pool_minute_limit := 183;
    when 'create_checkout' then
      v_cost := 33; v_owner_12h_limit := 24;
      v_pool_action := 'billing:pool:checkout';
      v_pool_12h_limit := 3300; v_pool_minute_limit := 132;
    when 'cancel_subscription' then
      v_cost := 12; v_owner_12h_limit := 12;
      v_pool_action := 'billing:pool:maintenance';
      v_pool_12h_limit := 1440; v_pool_minute_limit := 80;
    when 'cancel_checkout' then
      v_cost := 1; v_owner_12h_limit := 24;
      v_pool_action := 'billing:pool:maintenance';
      v_pool_12h_limit := 1440; v_pool_minute_limit := 80;
    when 'cancel_downgrade' then
      v_cost := 2; v_owner_12h_limit := 12;
      v_pool_action := 'billing:pool:maintenance';
      v_pool_12h_limit := 1440; v_pool_minute_limit := 80;
    else
      raise invalid_parameter_value using message = 'billing_action_invalid';
  end case;

  v_owner_action := 'billing:owner:' || p_action;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('reserve_owner_asaas_action', 0));

  select coalesce(sum(attempts) filter (where window_start = v_minute), 0)::integer,
         coalesce(sum(attempts), 0)::integer,
         min(window_start)
    into v_owner_minute_count, v_owner_12h_count, v_first_owner
    from private.rate_limits
   where action = v_owner_action
     and actor_key = p_actor::text
     and window_start >= v_now - interval '12 hours 1 minute';

  select coalesce(sum(attempts) filter (where window_start = v_minute), 0)::integer,
         coalesce(sum(attempts), 0)::integer,
         min(window_start)
    into v_pool_minute_count, v_pool_12h_count, v_first_pool
    from private.rate_limits
   where action = v_pool_action
     and actor_key = 'asaas'
     and window_start >= v_now - interval '12 hours 1 minute';

  if v_owner_minute_count >= 3 then
    v_retry := greatest(1, ceil(extract(epoch from v_minute + interval '1 minute' - v_now))::integer);
    return jsonb_build_object('allowed', false, 'reason', 'owner_minute', 'retry_after', v_retry);
  end if;
  if v_owner_12h_count >= v_owner_12h_limit then
    v_retry := greatest(1, ceil(extract(epoch from v_first_owner + interval '12 hours 1 minute' - v_now))::integer);
    return jsonb_build_object('allowed', false, 'reason', 'owner_12h', 'retry_after', v_retry);
  end if;
  if v_pool_minute_count + v_cost > v_pool_minute_limit then
    v_retry := greatest(1, ceil(extract(epoch from v_minute + interval '1 minute' - v_now))::integer);
    return jsonb_build_object('allowed', false, 'reason', 'pool_minute', 'retry_after', v_retry);
  end if;
  if v_pool_12h_count + v_cost > v_pool_12h_limit then
    v_retry := greatest(1, ceil(extract(epoch from v_first_pool + interval '12 hours 1 minute' - v_now))::integer);
    return jsonb_build_object('allowed', false, 'reason', 'pool_12h', 'retry_after', v_retry);
  end if;

  insert into private.rate_limits as rl(action, actor_key, window_start, attempts, updated_at)
  values (v_owner_action, p_actor::text, v_minute, 1, v_now)
  on conflict (action, actor_key, window_start) do update
    set attempts = rl.attempts + 1, updated_at = v_now;

  insert into private.rate_limits as rl(action, actor_key, window_start, attempts, updated_at)
  values (v_pool_action, 'asaas', v_minute, v_cost, v_now)
  on conflict (action, actor_key, window_start) do update
    set attempts = rl.attempts + excluded.attempts, updated_at = v_now;

  return jsonb_build_object('allowed', true, 'cost_reserved', v_cost);
end;
$function$
