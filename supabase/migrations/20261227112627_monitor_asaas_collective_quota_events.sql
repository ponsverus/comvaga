-- Reuse the existing occurrence/email queue. No extra cron or gateway request is needed.
CREATE OR REPLACE FUNCTION private.owner_asaas_action_limits(p_action text)
RETURNS TABLE(reservation_cost integer, owner_12h_limit integer, pool_action text,
  pool_12h_limit integer, pool_minute_limit integer)
LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $function$
  SELECT cost, owner_limit, pool, period_limit, minute_limit
  FROM (VALUES
    ('recover', 55, 12, 'billing:pool:recover', 2200, 165),
    ('reactivate', 61, 12, 'billing:pool:reactivate', 3050, 183),
    ('create_checkout', 33, 24, 'billing:pool:checkout', 3300, 132),
    ('cancel_subscription', 12, 12, 'billing:pool:maintenance', 1440, 80),
    ('cancel_checkout', 1, 24, 'billing:pool:maintenance', 1440, 80),
    ('cancel_downgrade', 2, 12, 'billing:pool:maintenance', 1440, 80)
  ) AS limits(action, cost, owner_limit, pool, period_limit, minute_limit)
  WHERE action = p_action;
$function$;
REVOKE ALL ON FUNCTION private.owner_asaas_action_limits(text) FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION private.owner_asaas_action_limits(text) IS
  'Defines the reservation cost and existing owner/shared budgets for each interactive Asaas action. Reading these limits does not reserve capacity.';

CREATE UNIQUE INDEX monitor_asaas_quota_open_episode_idx
ON private.monitor_occurrences (rule_code, (evidence->>'pool'), (evidence->>'window_kind'))
WHERE status = 'open' AND rule_code IN ('asaas_pool_quota_warning', 'asaas_pool_quota_blocked');
COMMENT ON INDEX private.monitor_asaas_quota_open_episode_idx IS
  'Allows only one open Asaas quota episode per signal, shared pool, and time-window kind. Resolved episodes retain their history.';

CREATE OR REPLACE FUNCTION private.record_asaas_quota_signal(
  p_signal text, p_pool text, p_window text, p_operation text,
  p_reserved integer, p_limit integer, p_cost integer, p_retry integer DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_rule text;
BEGIN
  IF p_signal IS NULL OR p_signal NOT IN ('warning', 'blocked')
    OR p_window IS NULL OR p_window NOT IN ('minute', 'rolling_12h')
    OR p_reserved IS NULL OR p_reserved < 0 OR p_limit IS NULL OR p_limit <= 0
    OR p_cost IS NULL OR p_cost <= 0
    OR NOT EXISTS (SELECT 1 FROM private.owner_asaas_action_limits(p_operation) c WHERE c.pool_action = p_pool)
  THEN RAISE EXCEPTION 'invalid_asaas_quota_signal'; END IF;
  IF p_signal = 'warning' AND
    (p_window <> 'rolling_12h' OR p_reserved::bigint * 100 < p_limit::bigint * 70)
  THEN RETURN; END IF;

  -- Same transaction lock/order as the reservation function and the periodic scan.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('reserve_owner_asaas_action', 0));
  v_rule := 'asaas_pool_quota_' || p_signal;
  INSERT INTO private.monitor_occurrences AS current_case
    (case_key, rule_code, business_id, opened_at, last_seen_at, evidence)
  VALUES (
    'asaas_quota:' || p_pool || ':' || p_signal || ':' || p_window || ':' || gen_random_uuid()::text,
    v_rule, NULL, v_now, v_now,
    jsonb_strip_nulls(jsonb_build_object(
      'pool', p_pool, 'window_kind', p_window, 'operation', p_operation,
      'detected_at', v_now,
      'reserved_units', p_reserved, 'limit_units', p_limit, 'cost_units', p_cost,
      'warning_percent', CASE WHEN p_signal = 'warning' THEN 70 ELSE NULL END,
      'retry_after_seconds', p_retry
    ))
  )
  ON CONFLICT (rule_code, (evidence->>'pool'), (evidence->>'window_kind'))
    WHERE status = 'open' AND rule_code IN ('asaas_pool_quota_warning', 'asaas_pool_quota_blocked')
  DO UPDATE SET evidence = CASE WHEN current_case.email_last_attempt_at IS NULL
      THEN current_case.evidence || excluded.evidence ELSE current_case.evidence END,
    last_seen_at = excluded.last_seen_at
  -- Freeze the message after its first send attempt so idempotent retries stay identical.
  -- Continue tracking activity, without resetting email state, token or idempotency key.
  WHERE current_case.last_seen_at <= v_now - interval '1 minute';
EXCEPTION WHEN OTHERS THEN
  -- A monitoring fault must not bypass a quota or reject an otherwise valid billing action.
  RAISE WARNING 'Asaas quota monitoring capture failed: %', SQLERRM;
END;
$function$;
REVOKE ALL ON FUNCTION private.record_asaas_quota_signal(text,text,text,text,integer,integer,integer,integer)
FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION private.record_asaas_quota_signal(text,text,text,text,integer,integer,integer,integer) IS
  'Records shared-budget warnings and blocked attempts in the existing queue. Coalesces activity at most once per minute and freezes email evidence after the first send attempt for idempotent retries. Capture failures are logged without changing billing decisions.';

CREATE OR REPLACE FUNCTION private.refresh_asaas_quota_monitoring()
RETURNS integer LANGUAGE plpgsql SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_minute timestamptz := date_trunc('minute', v_now);
  v_used integer;
  v_changed integer := 0;
  v_count integer;
  v_recovery_cost integer;
  v_recovered boolean;
  c record;
  m record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('reserve_owner_asaas_action', 0));

  -- Reconcile warnings even if no new action follows an earlier capture failure.
  FOR c IN SELECT limits.* FROM unnest(ARRAY['create_checkout','reactivate','recover','cancel_subscription']) a(action)
    CROSS JOIN LATERAL private.owner_asaas_action_limits(a.action) limits
  LOOP
    SELECT coalesce(sum(attempts), 0)::integer INTO v_used
      FROM private.rate_limits
      WHERE action = c.pool_action AND actor_key = 'asaas'
        AND window_start >= v_now - interval '12 hours 1 minute';
    IF v_used::bigint * 100 >= c.pool_12h_limit::bigint * 70 THEN
      PERFORM private.record_asaas_quota_signal('warning', c.pool_action, 'rolling_12h',
        CASE c.pool_action WHEN 'billing:pool:checkout' THEN 'create_checkout'
          WHEN 'billing:pool:reactivate' THEN 'reactivate'
          WHEN 'billing:pool:recover' THEN 'recover' ELSE 'cancel_subscription' END,
        v_used, c.pool_12h_limit, c.reservation_cost);
    END IF;
  END LOOP;

  FOR m IN SELECT * FROM private.monitor_occurrences
    WHERE status = 'open' AND email_status = 'accepted'
      AND rule_code IN ('asaas_pool_quota_warning', 'asaas_pool_quota_blocked')
  LOOP
    SELECT * INTO c FROM private.owner_asaas_action_limits(m.evidence->>'operation');
    IF NOT FOUND OR c.pool_action IS DISTINCT FROM m.evidence->>'pool' THEN CONTINUE; END IF;
    SELECT coalesce(sum(attempts), 0)::integer INTO v_used
      FROM private.rate_limits
      WHERE action = c.pool_action AND actor_key = 'asaas'
        AND window_start >= CASE WHEN m.evidence->>'window_kind' = 'minute'
          THEN v_minute ELSE v_now - interval '12 hours 1 minute' END;
    IF m.rule_code = 'asaas_pool_quota_warning' THEN
      -- Hysteresis avoids a fresh email on every oscillation around 70%.
      v_recovered := v_used::bigint * 100 < c.pool_12h_limit::bigint * 60;
    ELSE
      SELECT max(l.reservation_cost) INTO v_recovery_cost
        FROM unnest(ARRAY['create_checkout','reactivate','recover','cancel_subscription','cancel_checkout','cancel_downgrade']) a(action)
        CROSS JOIN LATERAL private.owner_asaas_action_limits(a.action) l
        WHERE l.pool_action = c.pool_action;
      -- Wait for a quiet episode, not just the next minute boundary.
      -- One extra minute covers the bounded evidence-update interval.
      v_recovered := m.last_seen_at <= v_now - interval '31 minutes'
        AND v_used + v_recovery_cost <= CASE WHEN m.evidence->>'window_kind' = 'minute'
          THEN c.pool_minute_limit ELSE c.pool_12h_limit END;
    END IF;
    IF v_recovered THEN
      UPDATE private.monitor_occurrences
        SET status = 'resolved', resolved_at = v_now, resolution_source = 'automatic',
          resolution_outcome = 'shared_quota_recovered', resolution_note = NULL
        WHERE id = m.id AND status = 'open' AND email_status = 'accepted';
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_changed := v_changed + v_count;
    END IF;
  END LOOP;
  RETURN v_changed;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Asaas quota monitoring refresh failed: %', SQLERRM;
  RETURN 0;
END;
$function$;
REVOKE ALL ON FUNCTION private.refresh_asaas_quota_monitoring() FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION private.refresh_asaas_quota_monitoring() IS
  'Checks the four shared reservation pools and opens warnings at 70 percent. Resolves accepted warnings below 60 percent and accepted blocks after the largest pool action fits and 31 quiet minutes. Pending emails remain eligible after early recovery. Uses the existing monitoring cron.';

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

  select reservation_cost, owner_12h_limit, pool_action, pool_12h_limit, pool_minute_limit
    into v_cost, v_owner_12h_limit, v_pool_action, v_pool_12h_limit, v_pool_minute_limit
    from private.owner_asaas_action_limits(p_action);
  if not found then
    raise invalid_parameter_value using message = 'billing_action_invalid';
  end if;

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
    perform private.record_asaas_quota_signal('blocked', v_pool_action, 'minute', p_action,
      v_pool_minute_count, v_pool_minute_limit, v_cost, v_retry);
    return jsonb_build_object('allowed', false, 'reason', 'pool_minute', 'retry_after', v_retry);
  end if;
  if v_pool_12h_count + v_cost > v_pool_12h_limit then
    v_retry := greatest(1, ceil(extract(epoch from v_first_pool + interval '12 hours 1 minute' - v_now))::integer);
    perform private.record_asaas_quota_signal('blocked', v_pool_action, 'rolling_12h', p_action,
      v_pool_12h_count, v_pool_12h_limit, v_cost, v_retry);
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

  if (v_pool_12h_count + v_cost)::bigint * 100 >= v_pool_12h_limit::bigint * 70 then
    perform private.record_asaas_quota_signal('warning', v_pool_action, 'rolling_12h', p_action,
      v_pool_12h_count + v_cost, v_pool_12h_limit, v_cost);
  end if;
  return jsonb_build_object('allowed', true, 'cost_reserved', v_cost);
end;
$function$;

CREATE OR REPLACE FUNCTION private.scan_monitor_occurrences()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_changed integer;
  v_url text;
  v_secret text;
begin
  perform private.refresh_billing_worker_runs();
  perform private.refresh_asaas_quota_monitoring();
  insert into private.monitor_occurrences (case_key, rule_code, business_id, evidence)
  select case_key, rule_code, business_id, evidence
  from (
    select * from private.monitor_active_signals()
    union all
    select * from private.billing_worker_monitor_signals()
  ) as signals
  on conflict (case_key) do update
    set rule_code = excluded.rule_code,
        evidence = excluded.evidence,
        last_seen_at = now(),
        email_status = 'pending',
        email_idempotency_key = gen_random_uuid(),
        email_last_attempt_at = null,
        email_accepted_at = null,
        email_last_error = null,
        email_provider_id = null,
        email_claim_token = null
  where private.monitor_occurrences.status = 'open'
    and excluded.rule_code in ('cancel_db_sync_failed', 'reactivation_failed')
    and private.monitor_occurrences.rule_code <> excluded.rule_code
    and private.monitor_occurrences.rule_code not in ('cancel_db_sync_failed', 'reactivation_failed');
  get diagnostics v_changed = row_count;

  if exists (
    select 1 from private.monitor_occurrences m
    where m.status = 'open'
      and (m.email_status = 'pending'
        or (m.email_status = 'sending'
          and m.email_last_attempt_at < now() - interval '10 minutes'))
  ) then
    select decrypted_secret into v_url
    from vault.decrypted_secrets where name = 'SUPABASE_PROJECT_URL';
    select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'BILLING_WORKER_SECRET';
    if nullif(v_url, '') is null or nullif(v_secret, '') is null then
      raise exception 'monitor_dispatch_configuration_missing';
    end if;
    perform net.http_post(
      url := rtrim(v_url, '/') || '/functions/v1/monitor-protections',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-billing-worker-secret', v_secret
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  end if;
  return v_changed;
end;
$function$;

COMMENT ON FUNCTION public.reserve_owner_asaas_action(uuid,text) IS
  'Reserves Asaas request capacity against both owner and shared rate limits. Returns a retry interval when a limit prevents reservation. Records shared-budget blocks and warnings without changing owner-limit behavior.';
COMMENT ON FUNCTION private.scan_monitor_occurrences() IS
  'Refreshes billing worker responses and Asaas quota episodes, collects the existing monitoring signals, and dispatches the existing email worker when open cases are due. Runs from the unchanged thirty-minute monitoring cron.';
