CREATE FUNCTION private.asaas_pool_limits() RETURNS TABLE(pool_action text,pool_12h_limit integer,pool_minute_limit integer)
 LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 VALUES ('billing:pool:recover',2200,165),('billing:pool:reactivate',3050,183),
 ('billing:pool:checkout',3300,132),('billing:pool:maintenance',1440,80),('billing:pool:background',10000,100)
$$;
REVOKE ALL ON FUNCTION private.asaas_pool_limits() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.asaas_pool_limits() IS 'Single source of collective Asaas budgets. Existing interactive budgets total 9990 units per twelve hours and are unchanged. Actual background requests have a separate 10000-unit budget, leaving 5010 below the documented 25000-request allowance for endpoint/contract variation and other consumers. Native provider refusals remain authoritative.';
CREATE OR REPLACE FUNCTION private.owner_asaas_action_limits(p_action text)
 RETURNS TABLE(reservation_cost integer,owner_12h_limit integer,pool_action text,pool_12h_limit integer,pool_minute_limit integer)
 LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT a.cost,a.owner_limit,a.pool,p.pool_12h_limit,p.pool_minute_limit FROM (VALUES
 ('recover',55,12,'billing:pool:recover'),('reactivate',61,12,'billing:pool:reactivate'),
 ('create_checkout',33,24,'billing:pool:checkout'),('cancel_subscription',12,12,'billing:pool:maintenance'),
 ('cancel_checkout',1,24,'billing:pool:maintenance'),('cancel_downgrade',2,12,'billing:pool:maintenance')
 ) a(action,cost,owner_limit,pool) JOIN private.asaas_pool_limits() p ON p.pool_action=a.pool WHERE a.action=p_action
$$;
CREATE OR REPLACE FUNCTION private.record_asaas_quota_signal(p_signal text, p_pool text, p_window text, p_operation text, p_reserved integer, p_limit integer, p_cost integer, p_retry integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_rule text;
BEGIN
  IF p_signal IS NULL OR p_signal NOT IN ('warning', 'blocked')
    OR p_window IS NULL OR p_window NOT IN ('minute', 'rolling_12h')
    OR p_reserved IS NULL OR p_reserved < 0 OR p_limit IS NULL OR p_limit <= 0
    OR p_cost IS NULL OR p_cost <= 0
    OR NOT (EXISTS (SELECT 1 FROM private.owner_asaas_action_limits(p_operation) c WHERE c.pool_action = p_pool) OR (p_operation IS NOT DISTINCT FROM 'background' AND p_pool IS NOT DISTINCT FROM 'billing:pool:background'))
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
$function$
;
CREATE FUNCTION public.reserve_asaas_background_call() RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='5s' AS $$
DECLARE t timestamptz:=clock_timestamp(); minute_at timestamptz:=date_trunc('minute',t); c record;
 used integer; minute_used integer; first_at timestamptz; delay integer; window_kind text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 SELECT greatest(0,ceil(extract(epoch from max(blocked_until)-t))::integer) INTO delay FROM private.external_service_cooldowns WHERE scope IN ('asaas_background','asaas_subscription_sync') AND blocked_until>t;
 IF delay>0 THEN RETURN jsonb_build_object('allowed',false,'retry_after',delay); END IF;
 delay:=NULL;
 SELECT * INTO c FROM private.asaas_pool_limits() WHERE pool_action='billing:pool:background';
 PERFORM pg_advisory_xact_lock(hashtextextended('reserve_owner_asaas_action',0));
 SELECT coalesce(sum(attempts),0)::integer,coalesce(sum(attempts) FILTER(WHERE window_start=minute_at),0)::integer,min(window_start)
 INTO used,minute_used,first_at FROM private.rate_limits WHERE action=c.pool_action AND actor_key='asaas' AND window_start>=t-interval '12 hours 1 minute';
 IF minute_used>=c.pool_minute_limit THEN
  delay:=greatest(1,ceil(extract(epoch from minute_at+interval '1 minute'-t))::integer);window_kind:='minute';
 ELSIF used>=c.pool_12h_limit THEN
  delay:=greatest(1,ceil(extract(epoch from first_at+interval '12 hours 1 minute'-t))::integer);window_kind:='rolling_12h';
 END IF;
 IF window_kind IS NOT NULL THEN
  PERFORM private.record_asaas_quota_signal('blocked',c.pool_action,window_kind,'background',CASE WHEN window_kind='minute' THEN minute_used ELSE used END,
   CASE WHEN window_kind='minute' THEN c.pool_minute_limit ELSE c.pool_12h_limit END,1,delay);
  RETURN jsonb_build_object('allowed',false,'retry_after',delay);
 END IF;
 INSERT INTO private.rate_limits AS r(action,actor_key,window_start,attempts,updated_at) VALUES(c.pool_action,'asaas',minute_at,1,t)
 ON CONFLICT(action,actor_key,window_start) DO UPDATE SET attempts=r.attempts+1,updated_at=t;
 IF (used+1)::bigint*100>=c.pool_12h_limit::bigint*70 THEN PERFORM private.record_asaas_quota_signal('warning',c.pool_action,'rolling_12h','background',used+1,c.pool_12h_limit,1); END IF;
 RETURN jsonb_build_object('allowed',true);
END $$;
REVOKE ALL ON FUNCTION public.reserve_asaas_background_call() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_asaas_background_call() TO service_role;
COMMENT ON FUNCTION public.reserve_asaas_background_call() IS 'Reserves one actual scheduled Asaas HTTP request, not an estimate for an entire business. Admission failure returns a durable wait without throwing away counters or consuming workflow failure attempts. Uses the existing rate-limit store and central quota episodes.';
CREATE OR REPLACE FUNCTION private.refresh_asaas_quota_monitoring()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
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
    UNION ALL SELECT 1,0,pool_action,pool_12h_limit,pool_minute_limit FROM private.asaas_pool_limits() WHERE pool_action='billing:pool:background'
  LOOP
    SELECT coalesce(sum(attempts), 0)::integer INTO v_used
      FROM private.rate_limits
      WHERE action = c.pool_action AND actor_key = 'asaas'
        AND window_start >= v_now - interval '12 hours 1 minute';
    IF v_used::bigint * 100 >= c.pool_12h_limit::bigint * 70 THEN
      PERFORM private.record_asaas_quota_signal('warning', c.pool_action, 'rolling_12h',
        CASE c.pool_action WHEN 'billing:pool:checkout' THEN 'create_checkout'
          WHEN 'billing:pool:reactivate' THEN 'reactivate'
          WHEN 'billing:pool:recover' THEN 'recover' WHEN 'billing:pool:background' THEN 'background' ELSE 'cancel_subscription' END,
        v_used, c.pool_12h_limit, c.reservation_cost);
    END IF;
  END LOOP;

  FOR m IN SELECT * FROM private.monitor_occurrences
    WHERE status = 'open' AND email_status = 'accepted'
      AND rule_code IN ('asaas_pool_quota_warning', 'asaas_pool_quota_blocked')
  LOOP
    SELECT * INTO c FROM private.owner_asaas_action_limits(m.evidence->>'operation');
    IF m.evidence->>'operation'='background' THEN SELECT 1 AS reservation_cost,0 AS owner_12h_limit,p.* INTO c FROM private.asaas_pool_limits() p WHERE pool_action='billing:pool:background'; END IF;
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
      SELECT coalesce(max(l.reservation_cost),1) INTO v_recovery_cost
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
$function$
;

CREATE FUNCTION public.defer_billing_event(p_event uuid,p_worker text,p_seconds integer) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='5s' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 IF p_seconds NOT BETWEEN 1 AND 2147483647 THEN RAISE EXCEPTION 'invalid_retry_delay'; END IF;
 UPDATE public.billing_events SET processing_status='retryable',attempt_count=greatest(attempt_count-1,0),
  next_attempt_at=clock_timestamp()+make_interval(secs=>p_seconds),locked_by=NULL,locked_at=NULL,processing_started_at=NULL,
  processing_error='asaas_provider_wait'
 WHERE id=p_event AND processing_status='processing' AND locked_by=p_worker;
 IF FOUND THEN PERFORM private.defer_external_service('asaas_background',p_seconds);RETURN true;END IF;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.defer_billing_event(uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.defer_billing_event(uuid,text,integer) TO service_role;
COMMENT ON FUNCTION public.defer_billing_event(uuid,text,integer) IS 'Preserves a known provider or admission wait without spending an event failure attempt. Ownership fences late responses, and existing event idempotency/upgrade recovery remains authoritative on resume.';
