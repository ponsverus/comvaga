-- Policies only: execution history stays in pg_cron and incidents stay in the central.
CREATE TABLE private.routine_monitor_policies (
 routine_name text PRIMARY KEY CHECK(routine_name~'^[a-z][a-z0-9_-]{0,99}$'),
 display_name text NOT NULL CHECK(length(display_name) BETWEEN 1 AND 120),
 monitoring_enabled boolean NOT NULL DEFAULT false,
 monitoring_since timestamptz NOT NULL DEFAULT now(),
 failure_threshold integer NOT NULL CHECK(failure_threshold BETWEEN 1 AND 1000),
 max_success_age interval NOT NULL CHECK(max_success_age BETWEEN interval '1 minute' AND interval '30 days'),
 max_run_age interval NOT NULL DEFAULT interval '2 minutes' CHECK(max_run_age>interval '0' AND max_run_age<=max_success_age)
);
ALTER TABLE private.routine_monitor_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.routine_monitor_policies FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE private.routine_monitor_policies IS 'Administrator-only supervision policies for named scheduled SQL routines. Stores alert criteria absent from pg_cron, not copied schedules, commands, execution logs or domain retry limits. Enabling supervision means the routine is expected to exist and be active.';
COMMENT ON COLUMN private.routine_monitor_policies.routine_name IS 'Stable pg_cron job name used to find the current job even after its numeric ID changes.';
COMMENT ON COLUMN private.routine_monitor_policies.display_name IS 'Human-readable routine label frozen in the initial evidence of an incident.';
COMMENT ON COLUMN private.routine_monitor_policies.monitoring_enabled IS 'Whether this project expects the named routine to exist, stay active and meet the policy. Does not change the cron job itself.';
COMMENT ON COLUMN private.routine_monitor_policies.monitoring_since IS 'Start of the supervised epoch. Re-enabling starts a new epoch, excluding old failures from its consecutive-failure count.';
COMMENT ON COLUMN private.routine_monitor_policies.failure_threshold IS 'Confirmed failed SQL executions since the last successful execution required to open a case. Does not stop or retry the routine.';
COMMENT ON COLUMN private.routine_monitor_policies.max_success_age IS 'Maximum elapsed time without confirmed SQL success, measured from activation or the latest success. Independent of local calendar dates and distinct from the cron schedule.';
COMMENT ON COLUMN private.routine_monitor_policies.max_run_age IS 'Elapsed time after which an unfinished execution requires attention as unconfirmed work, not as a proven SQL failure.';

CREATE FUNCTION private.guard_routine_monitor_epoch() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF new.monitoring_enabled AND NOT old.monitoring_enabled THEN new.monitoring_since:=now(); END IF;
 RETURN new;
END $$;
CREATE TRIGGER routine_monitor_epoch BEFORE UPDATE ON private.routine_monitor_policies
 FOR EACH ROW EXECUTE FUNCTION private.guard_routine_monitor_epoch();
COMMENT ON TRIGGER routine_monitor_epoch ON private.routine_monitor_policies IS 'Restarts supervision timing after deliberate re-enablement, avoiding stale failure counts.';
COMMENT ON FUNCTION private.guard_routine_monitor_epoch() IS 'Starts a fresh observation epoch when an administrator re-enables routine supervision; does not alter scheduled jobs.';
REVOKE ALL ON FUNCTION private.guard_routine_monitor_epoch() FROM PUBLIC,anon,authenticated,service_role;

CREATE INDEX monitor_routine_episode_idx ON private.monitor_occurrences((evidence->>'routine_name'),opened_at DESC)
 WHERE rule_code='scheduled_routine_issue';
COMMENT ON INDEX private.monitor_routine_episode_idx IS 'Finds the latest routine episode and durable recovery checkpoint without scanning unrelated central cases.';

CREATE FUNCTION private.read_routine_monitor(p private.routine_monitor_policies) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE j record; previous jsonb; success_at timestamptz; success_id bigint;
 baseline timestamptz; failed integer:=0; first_failure bigint; unfinished timestamptz;
 issue text; jobs integer; evidence jsonb;
BEGIN
 -- The central evidence is a bounded checkpoint, surviving pg_cron history retention.
 SELECT m.evidence INTO previous FROM private.monitor_occurrences m
 WHERE m.rule_code='scheduled_routine_issue' AND m.evidence->>'routine_name'=p.routine_name
  AND (m.evidence->>'policy_since')::timestamptz=p.monitoring_since
 ORDER BY m.opened_at DESC,m.id DESC LIMIT 1;
 SELECT count(*) INTO jobs FROM cron.job WHERE jobname=p.routine_name;
 SELECT jobid,active INTO j FROM cron.job WHERE jobname=p.routine_name ORDER BY jobid LIMIT 1;
 IF jobs=0 THEN issue:='job_missing';
 ELSIF jobs>1 THEN issue:='job_ambiguous';
 ELSIF NOT j.active THEN issue:='job_disabled';
 ELSIF current_setting('cron.log_run',true)='off' THEN issue:='history_disabled'; END IF;
 IF jobs=1 THEN
  SELECT end_time,runid INTO success_at,success_id FROM cron.job_run_details
  WHERE jobid=j.jobid AND status='succeeded' AND end_time IS NOT NULL
   AND start_time>=p.monitoring_since AND end_time<=now() AND end_time>=start_time
  ORDER BY end_time DESC,runid DESC LIMIT 1;
 END IF;
 baseline:=greatest(p.monitoring_since,success_at,
  (previous->'initial'->>'baseline_success_at')::timestamptz,
  (previous->>'recovery_success_at')::timestamptz);
 IF jobs=1 THEN
  SELECT count(*)::integer,min(runid) INTO failed,first_failure FROM cron.job_run_details
  WHERE jobid=j.jobid AND status='failed' AND start_time>=baseline AND start_time<=now();
  SELECT min(start_time) INTO unfinished FROM cron.job_run_details
  WHERE jobid=j.jobid AND status NOT IN ('succeeded','failed') AND end_time IS NULL
   AND start_time>=baseline AND start_time<=now();
 END IF;
 IF issue IS NULL THEN
  IF failed>=p.failure_threshold THEN issue:='consecutive_failures';
  ELSIF unfinished IS NOT NULL AND now()-unfinished>p.max_run_age THEN issue:='run_unconfirmed';
  ELSIF now()-baseline>p.max_success_age THEN issue:='success_overdue'; END IF;
 END IF;
 evidence:=jsonb_build_object('issue',issue,'job_id',j.jobid,'baseline_success_at',baseline,
  'latest_success_at',success_at,'latest_success_run_id',success_id,
  'observed_failures',failed,'first_failed_run_id',first_failure,'unfinished_since',unfinished);
 RETURN evidence;
END $$;
COMMENT ON FUNCTION private.read_routine_monitor(private.routine_monitor_policies) IS 'Read-only observation of SQL scheduler health: distinguishes confirmed failures, overdue success, unfinished runs and missing or disabled jobs. Never infers external provider completion from cron success.';
REVOKE ALL ON FUNCTION private.read_routine_monitor(private.routine_monitor_policies) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.refresh_routine_monitoring() RETURNS integer LANGUAGE plpgsql
 SET search_path='' AS $$
DECLARE p private.routine_monitor_policies; observation jsonb; incident private.monitor_occurrences;
 payload jsonb; baseline timestamptz; success_at timestamptz;
 key text; changed integer:=0; changed_now integer;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('routine-monitor-refresh',0)) THEN RETURN 0; END IF;
 FOR p IN SELECT * FROM private.routine_monitor_policies ORDER BY routine_name FOR UPDATE LOOP
  IF NOT p.monitoring_enabled THEN
   -- Explicit administrator suppression is not reported as operational recovery.
   UPDATE private.monitor_occurrences SET status='resolved',resolved_at=now(),
    resolution_source='automatic',resolution_outcome='routine_supervision_disabled'
   WHERE rule_code='scheduled_routine_issue' AND status='open' AND evidence->>'routine_name'=p.routine_name
    AND (email_status='accepted' OR (email_status='pending' AND email_last_attempt_at IS NULL));
   CONTINUE;
  END IF;
  observation:=private.read_routine_monitor(p);
  success_at:=(observation->>'latest_success_at')::timestamptz;
  -- A new SQL success is recovery evidence only while the job configuration is healthy.
  IF (observation->>'issue' IS NULL OR observation->>'issue' IN ('consecutive_failures','run_unconfirmed','success_overdue'))
   AND success_at IS NOT NULL THEN
   UPDATE private.monitor_occurrences m SET evidence=m.evidence||jsonb_build_object(
    'recovery_success_at',success_at,'recovery_success_run_id',observation->'latest_success_run_id')
   WHERE m.rule_code='scheduled_routine_issue' AND m.status='open'
    AND m.evidence->>'routine_name'=p.routine_name AND m.evidence->>'recovery_success_at' IS NULL
    AND success_at>m.opened_at;
  END IF;
  -- Keep active/uncertain email claims valid. The formatter uses immutable initial evidence.
  UPDATE private.monitor_occurrences m SET status='resolved',resolved_at=now(),
   resolution_source='automatic',resolution_outcome='routine_sql_success_confirmed'
  WHERE m.rule_code='scheduled_routine_issue' AND m.status='open'
   AND m.evidence->>'routine_name'=p.routine_name AND m.evidence->>'recovery_success_at' IS NOT NULL
   AND (m.email_status='accepted' OR (m.email_status='pending' AND m.email_last_attempt_at IS NULL));
  IF observation->>'issue' IS NULL THEN CONTINUE; END IF;
  -- Reuse an active episode despite issue escalation or history purging.
  SELECT * INTO incident FROM private.monitor_occurrences m
  WHERE m.rule_code='scheduled_routine_issue' AND m.evidence->>'routine_name'=p.routine_name
   AND (m.evidence->>'policy_since')::timestamptz=p.monitoring_since
   AND m.evidence->>'recovery_success_at' IS NULL
   AND (m.status='open' OR (m.evidence->'initial'->>'baseline_success_at')::timestamptz>=(observation->>'baseline_success_at')::timestamptz)
  ORDER BY m.opened_at DESC,m.id DESC LIMIT 1;
  IF FOUND THEN
   UPDATE private.monitor_occurrences m SET last_seen_at=now(),evidence=m.evidence||jsonb_build_object('latest',observation)
    WHERE id=incident.id AND status='open';
   CONTINUE; -- A manual resolution stays suppressed until a new successful epoch.
  END IF;
  baseline:=(observation->>'baseline_success_at')::timestamptz;
  key:='routine:'||p.routine_name||':'||extract(epoch FROM p.monitoring_since)::text||':'||extract(epoch FROM baseline)::text;
  payload:=jsonb_build_object('routine_name',p.routine_name,'policy_since',p.monitoring_since,
   'initial',observation||jsonb_build_object('display_name',p.display_name,'failure_threshold',p.failure_threshold,
    'max_success_seconds',extract(epoch FROM p.max_success_age),'max_run_seconds',extract(epoch FROM p.max_run_age)));
  INSERT INTO private.monitor_occurrences(case_key,rule_code,evidence)
   VALUES(key,'scheduled_routine_issue',payload) ON CONFLICT(case_key) DO NOTHING;
  GET DIAGNOSTICS changed_now=ROW_COUNT;changed:=changed+changed_now;
 END LOOP;
 RETURN changed;
END $$;
COMMENT ON FUNCTION private.refresh_routine_monitoring() IS 'Maintains one incident per uninterrupted routine episode using existing central claims and provider keys. Preserves initial email evidence, recovered checkpoints and manual suppression across cron history cleanup. Does not stop, retry or modify jobs.';
REVOKE ALL ON FUNCTION private.refresh_routine_monitoring() FROM PUBLIC,anon,authenticated,service_role;
