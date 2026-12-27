-- Run only against an isolated test database after applying the migration.
-- The fixture replaces quota/monitor rows inside a transaction and rolls back.
BEGIN;
SET LOCAL request.jwt.claim.role = 'service_role';
CREATE FUNCTION pg_temp.check_case(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %', label; END IF; END $$;

DO $test$
DECLARE
  actor uuid := '00000000-0000-4000-8000-000000000001';
  result jsonb;
  first_case uuid;
  first_key uuid;
  first_token uuid;
  first_evidence jsonb;
  c record;
  cases integer := 0;
BEGIN
  TRUNCATE private.rate_limits, private.monitor_occurrences;
  PERFORM pg_temp.check_case((
    SELECT count(*)=6 FROM (VALUES
      ('recover',55,12,'billing:pool:recover',2200,165),
      ('reactivate',61,12,'billing:pool:reactivate',3050,183),
      ('create_checkout',33,24,'billing:pool:checkout',3300,132),
      ('cancel_subscription',12,12,'billing:pool:maintenance',1440,80),
      ('cancel_checkout',1,24,'billing:pool:maintenance',1440,80),
      ('cancel_downgrade',2,12,'billing:pool:maintenance',1440,80)
    ) e(action,cost,owner_limit,pool,period_limit,minute_limit)
    CROSS JOIN LATERAL private.owner_asaas_action_limits(e.action) l
    WHERE (l.reservation_cost,l.owner_12h_limit,l.pool_action,l.pool_12h_limit,l.pool_minute_limit)
      =(e.cost,e.owner_limit,e.pool,e.period_limit,e.minute_limit)
  ),'all existing costs and limits are preserved');cases:=cases+1;
  FOR c IN SELECT * FROM (VALUES ('create_checkout',33),('reactivate',61),('recover',55),
    ('cancel_subscription',12),('cancel_checkout',1),('cancel_downgrade',2)) v(action,cost)
  LOOP
    TRUNCATE private.rate_limits;
    result := public.reserve_owner_asaas_action(actor,c.action);
    PERFORM pg_temp.check_case((result->>'allowed')::boolean AND (result->>'cost_reserved')::int=c.cost,'unchanged cost: '||c.action);
    cases := cases+1;
  END LOOP;
  PERFORM pg_temp.check_case(NOT EXISTS(SELECT 1 FROM private.monitor_occurrences),'ordinary actions create no alerts'); cases:=cases+1;

  FOR c IN SELECT a.action,l.* FROM unnest(ARRAY['create_checkout','reactivate','recover','cancel_subscription']) a(action)
    CROSS JOIN LATERAL private.owner_asaas_action_limits(a.action) l
  LOOP
    TRUNCATE private.rate_limits,private.monitor_occurrences;
    INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
      VALUES(c.pool_action,'asaas',date_trunc('minute',clock_timestamp())-interval '1 hour',c.pool_12h_limit*7/10-c.reservation_cost);
    result:=public.reserve_owner_asaas_action(actor,c.action);
    PERFORM pg_temp.check_case((result->>'allowed')::boolean,'warning keeps billing action allowed');
    PERFORM pg_temp.check_case((SELECT count(*)=1 FROM private.monitor_occurrences WHERE rule_code='asaas_pool_quota_warning' AND evidence->>'pool'=c.pool_action),'warning at 70 percent: '||c.action);cases:=cases+1;
  END LOOP;

  TRUNCATE private.rate_limits,private.monitor_occurrences;
  INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
    VALUES('billing:pool:checkout','asaas',date_trunc('minute',clock_timestamp())-interval '1 hour',2244);
  result:=public.reserve_owner_asaas_action(actor,'create_checkout');
  PERFORM pg_temp.check_case((result->>'allowed')::boolean AND NOT EXISTS(SELECT 1 FROM private.monitor_occurrences),'69 percent stays silent');cases:=cases+1;
  result:=public.reserve_owner_asaas_action(actor,'create_checkout');
  SELECT id,email_idempotency_key INTO first_case,first_key FROM private.monitor_occurrences;
  first_token:=gen_random_uuid();
  UPDATE private.monitor_occurrences SET email_status='sending',email_claim_token=first_token,
    email_last_attempt_at=clock_timestamp();
  SELECT evidence INTO first_evidence FROM private.monitor_occurrences WHERE id=first_case;
  result:=public.reserve_owner_asaas_action(actor,'create_checkout');
  PERFORM pg_temp.check_case((SELECT count(*)=1 AND bool_and(email_idempotency_key=first_key AND email_claim_token=first_token AND email_status='sending') FROM private.monitor_occurrences),'repeated warning preserves active email claim');cases:=cases+1;
  UPDATE private.monitor_occurrences SET last_seen_at=clock_timestamp()-interval '2 minutes',email_status='accepted',email_claim_token=NULL;
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT email_status='accepted' AND email_idempotency_key=first_key FROM private.monitor_occurrences WHERE id=first_case),'periodic refresh never rearms an accepted warning');cases:=cases+1;
  PERFORM pg_temp.check_case((SELECT evidence=first_evidence FROM private.monitor_occurrences WHERE id=first_case),'email evidence is frozen after the first delivery attempt');cases:=cases+1;

  TRUNCATE private.rate_limits,private.monitor_occurrences;
  INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
    VALUES('billing:pool:checkout','asaas',date_trunc('minute',clock_timestamp()),132);
  FOR i IN 1..20 LOOP result:=public.reserve_owner_asaas_action(actor,'create_checkout'); END LOOP;
  PERFORM pg_temp.check_case(result->>'reason'='pool_minute' AND (result->>'retry_after')::int>0,'minute block contract');cases:=cases+1;
  PERFORM pg_temp.check_case((SELECT count(*)=1 FROM private.monitor_occurrences WHERE rule_code='asaas_pool_quota_blocked' AND evidence->>'window_kind'='minute'),'twenty blocked clicks share one episode');cases:=cases+1;
  PERFORM pg_temp.check_case((SELECT count(*)=1 AND sum(attempts)=132 FROM private.rate_limits),'blocked attempts reserve no extra units');cases:=cases+1;
  SELECT id INTO first_case FROM private.monitor_occurrences;
  TRUNCATE private.rate_limits;
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT status='open' AND email_status='pending' FROM private.monitor_occurrences WHERE id=first_case),'transient block survives recovery before email dispatch');cases:=cases+1;
  UPDATE private.monitor_occurrences SET email_status='accepted',last_seen_at=clock_timestamp()-interval '5 minutes';
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT status='open' FROM private.monitor_occurrences WHERE id=first_case),'minute reset alone does not end a noisy episode');cases:=cases+1;
  UPDATE private.monitor_occurrences SET last_seen_at=clock_timestamp()-interval '32 minutes';
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT status='resolved' AND resolution_outcome='shared_quota_recovered' FROM private.monitor_occurrences WHERE id=first_case),'quiet recovered block closes automatically');cases:=cases+1;
  INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
    VALUES('billing:pool:checkout','asaas',date_trunc('minute',clock_timestamp()),132);
  result:=public.reserve_owner_asaas_action(actor,'create_checkout');
  PERFORM pg_temp.check_case((SELECT count(*)=2 FROM private.monitor_occurrences) AND (SELECT count(*)=1 FROM private.monitor_occurrences WHERE status='open'),'a later block creates a new episode while retaining history');cases:=cases+1;

  TRUNCATE private.rate_limits,private.monitor_occurrences;
  INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
    VALUES('billing:pool:checkout','asaas',date_trunc('minute',clock_timestamp())-interval '1 hour',3280);
  result:=public.reserve_owner_asaas_action(actor,'create_checkout');
  PERFORM pg_temp.check_case(result->>'reason'='pool_12h' AND EXISTS(SELECT 1 FROM private.monitor_occurrences WHERE evidence->>'window_kind'='rolling_12h'),'long-window block is recorded');cases:=cases+1;
  UPDATE private.monitor_occurrences SET email_status='accepted',last_seen_at=clock_timestamp()-interval '32 minutes';
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case(EXISTS(SELECT 1 FROM private.monitor_occurrences WHERE status='open' AND rule_code='asaas_pool_quota_blocked'),'blocked episode stays open without enough capacity');cases:=cases+1;
  UPDATE private.rate_limits SET attempts=3267;
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case(EXISTS(SELECT 1 FROM private.monitor_occurrences WHERE status='resolved' AND rule_code='asaas_pool_quota_blocked'),'blocked episode closes when a full action fits');cases:=cases+1;

  TRUNCATE private.rate_limits,private.monitor_occurrences;
  INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
    VALUES('billing:pool:maintenance','asaas',date_trunc('minute',clock_timestamp()),80);
  result:=public.reserve_owner_asaas_action(actor,'cancel_checkout');
  UPDATE private.monitor_occurrences SET email_status='accepted',last_seen_at=clock_timestamp()-interval '32 minutes';
  UPDATE private.rate_limits SET attempts=75;
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT status='open' FROM private.monitor_occurrences),'shared maintenance episode waits for all supported action costs');cases:=cases+1;
  UPDATE private.rate_limits SET attempts=68;
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT status='resolved' FROM private.monitor_occurrences),'shared maintenance episode ends when its largest action fits');cases:=cases+1;

  TRUNCATE private.rate_limits,private.monitor_occurrences;
  INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
    VALUES('billing:owner:create_checkout',actor::text,date_trunc('minute',clock_timestamp()),3),
      ('billing:pool:checkout','asaas',date_trunc('minute',clock_timestamp()),132);
  result:=public.reserve_owner_asaas_action(actor,'create_checkout');
  PERFORM pg_temp.check_case(result->>'reason'='owner_minute' AND NOT EXISTS(SELECT 1 FROM private.monitor_occurrences),'owner-minute blocks do not become shared-quota alerts');cases:=cases+1;
  UPDATE private.rate_limits SET window_start=date_trunc('minute',clock_timestamp())-interval '1 hour',attempts=24 WHERE actor_key=actor::text;
  result:=public.reserve_owner_asaas_action(actor,'create_checkout');
  PERFORM pg_temp.check_case(result->>'reason'='owner_12h' AND NOT EXISTS(SELECT 1 FROM private.monitor_occurrences),'owner-period blocks do not become shared-quota alerts');cases:=cases+1;

  TRUNCATE private.rate_limits,private.monitor_occurrences;
  INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
    VALUES('billing:pool:checkout','asaas',date_trunc('minute',clock_timestamp())-interval '1 hour',2310);
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT count(*)=1 FROM private.monitor_occurrences),'scan can recover a previously missed warning');cases:=cases+1;
  TRUNCATE private.rate_limits;
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT status='open' AND email_status='pending' FROM private.monitor_occurrences),'warning remains queued after recovery');cases:=cases+1;
  UPDATE private.monitor_occurrences SET email_status='accepted';
  INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
    VALUES('billing:pool:checkout','asaas',date_trunc('minute',clock_timestamp())-interval '1 hour',1980);
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT status='open' FROM private.monitor_occurrences),'60 percent keeps warning episode stable');cases:=cases+1;
  UPDATE private.rate_limits SET attempts=1979;
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT status='resolved' FROM private.monitor_occurrences),'warning closes below 60 percent');cases:=cases+1;
  UPDATE private.rate_limits SET attempts=2310;
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case((SELECT count(*)=2 FROM private.monitor_occurrences),'warning can recur after recovery');cases:=cases+1;

  INSERT INTO private.monitor_occurrences(case_key,rule_code,evidence)
    VALUES('existing:fixture','notification_error','{}');
  PERFORM private.refresh_asaas_quota_monitoring();
  PERFORM pg_temp.check_case(EXISTS(SELECT 1 FROM private.monitor_occurrences WHERE case_key='existing:fixture' AND status='open' AND email_status='pending'),'other central cases are untouched');cases:=cases+1;

  BEGIN
    PERFORM public.reserve_owner_asaas_action(actor,'invalid');
    RAISE EXCEPTION 'FAILED: invalid action accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    PERFORM pg_temp.check_case(SQLERRM='billing_action_invalid','invalid-action contract');
  END;cases:=cases+1;
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  BEGIN
    PERFORM public.reserve_owner_asaas_action(actor,'create_checkout');
    RAISE EXCEPTION 'FAILED: unauthorized action accepted';
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check_case(SQLERRM='service_role_required','authorization contract');
  END;cases:=cases+1;
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  RAISE NOTICE 'PASS: % quota monitoring cases',cases;
END;
$test$;

-- Inject a monitor-table write fault: quota enforcement still works in both paths.
TRUNCATE private.rate_limits,private.monitor_occurrences;
CREATE FUNCTION pg_temp.reject_monitor_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'simulated_monitor_storage_failure'; END $$;
CREATE TRIGGER simulated_monitor_storage_failure BEFORE INSERT ON private.monitor_occurrences
FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_monitor_write();
INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
VALUES('billing:pool:checkout','asaas',date_trunc('minute',clock_timestamp())-interval '1 hour',2277);
SELECT pg_temp.check_case((public.reserve_owner_asaas_action('00000000-0000-4000-8000-000000000001','create_checkout')->>'allowed')::boolean,'monitor fault does not reject an allowed action');
SELECT pg_temp.check_case((SELECT sum(attempts)=2310 FROM private.rate_limits WHERE actor_key='asaas'),'allowed reservation remains charged during monitor fault');
INSERT INTO private.rate_limits(action,actor_key,window_start,attempts)
VALUES('billing:pool:maintenance','asaas',date_trunc('minute',clock_timestamp()),72);
SELECT pg_temp.check_case(public.reserve_owner_asaas_action('00000000-0000-4000-8000-000000000001','cancel_subscription')->>'reason'='pool_minute','monitor fault never bypasses a shared block');
SELECT pg_temp.check_case((SELECT attempts=72 FROM private.rate_limits WHERE action='billing:pool:maintenance'),'blocked reservation stays unchanged during monitor fault');
ROLLBACK;
