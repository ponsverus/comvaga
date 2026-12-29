-- Expected Auth quota denials return normally so earlier budgets remain consumed.
-- Other callers retain the existing exception-based private.check_rate_limit contract.
CREATE FUNCTION private.consume_auth_rate_limit(p_action text,p_actor_key text,p_limit integer,p_window_seconds integer)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_window timestamptz; v_attempts integer;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('identifier_login_ip','identifier_login_account_ip',
  'signup_request_ip','signup_request_email','signup_confirmation_email') THEN RAISE EXCEPTION 'auth_rate_action_invalid'; END IF;
 IF p_actor_key IS NULL OR btrim(p_actor_key)='' THEN RAISE EXCEPTION 'rate_limit_actor_missing'; END IF;
 IF p_limit IS NULL OR p_limit<1 OR p_limit>=2147483647 OR p_window_seconds IS NULL OR p_window_seconds<1 THEN
  RAISE EXCEPTION 'rate_limit_config_invalid';
 END IF;
 v_window:=to_timestamp(floor(extract(epoch FROM now())/p_window_seconds)*p_window_seconds);
 INSERT INTO private.rate_limits AS r(action,actor_key,window_start,attempts,updated_at)
 VALUES(p_action,p_actor_key,v_window,1,now())
 ON CONFLICT(action,actor_key,window_start) DO UPDATE
 SET attempts=least(r.attempts,p_limit)+1,updated_at=now()
 RETURNING attempts INTO v_attempts;
 RETURN v_attempts<=p_limit;
END $$;
REVOKE ALL ON FUNCTION private.consume_auth_rate_limit(text,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.consume_auth_rate_limit(text,text,integer,integer) IS
 'Internal non-throwing Auth quota consumption in the existing counters and fixed windows. Saturates at limit plus one; normal denials preserve preceding budget writes. No account-wide login lock.';

CREATE OR REPLACE FUNCTION public.reserve_identifier_login(p_identifier text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
DECLARE
 v_identifier text := lower(btrim(coalesce(p_identifier,'')));
 v_ip text := 'unknown';
 v_uid uuid;
 v_email text;
BEGIN
 IF length(v_identifier)<1 OR length(v_identifier)>254 THEN RAISE EXCEPTION 'invalid_identifier'; END IF;
 BEGIN v_ip := host(p_ip::inet); EXCEPTION WHEN invalid_text_representation THEN v_ip := 'unknown'; END;
 IF NOT private.consume_auth_rate_limit('identifier_login_ip',md5(coalesce(v_ip,'unknown')),30,60) THEN
  RETURN jsonb_build_object('allowed',false);
 END IF;
 IF left(v_identifier,1)='@' OR strpos(v_identifier,'@')=0 THEN
  v_identifier:=regexp_replace(v_identifier,'^@','');
  SELECT a.id,a.email INTO v_uid,v_email FROM public.users u JOIN auth.users a ON a.id=u.id
    WHERE u.username=v_identifier AND a.deleted_at IS NULL;
 ELSE
  SELECT a.id,a.email INTO v_uid,v_email FROM auth.users a JOIN public.users u ON u.id=a.id
    WHERE lower(a.email)=v_identifier AND a.deleted_at IS NULL;
 END IF;
 -- Keep aliases together within one origin, without blocking other origins for this account.
 IF NOT private.consume_auth_rate_limit('identifier_login_account_ip',md5(jsonb_build_array(coalesce(v_uid::text,md5(v_identifier)),coalesce(v_ip,'unknown'))::text),10,600) THEN
  RETURN jsonb_build_object('allowed',false);
 END IF;
 RETURN jsonb_build_object('allowed',true,'email',v_email,'ip',coalesce(v_ip,'unknown'));
END;
$function$
;

DROP FUNCTION public.reserve_signup_request(text,text);
CREATE OR REPLACE FUNCTION public.reserve_signup_request(p_email text, p_ip text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ip text := 'unknown';
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_email_key text;
begin
  if v_email is null or v_email = '' or pg_catalog.length(v_email) > 254 then
    raise invalid_parameter_value using message = 'invalid_signup_email';
  end if;

  if p_ip is not null and pg_catalog.length(p_ip) <= 45 then
    begin
      v_ip := pg_catalog.host(p_ip::pg_catalog.inet);
    exception when invalid_text_representation then
      v_ip := 'unknown';
    end;
  end if;

  v_email_key := pg_catalog.md5(v_email);
  IF NOT private.consume_auth_rate_limit('signup_request_ip', pg_catalog.md5(v_ip), 20, 60) THEN RETURN 'rate_limit_exceeded'; END IF;
  IF NOT private.consume_auth_rate_limit('signup_request_email', v_email_key, 5, 60) THEN RETURN 'rate_limit_exceeded'; END IF;

  IF NOT private.consume_auth_rate_limit('signup_confirmation_email', v_email_key, 1, 60) THEN RETURN 'cooldown'; END IF;
  RETURN 'reserved';
end;
$function$
;
REVOKE ALL ON FUNCTION public.reserve_signup_request(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_signup_request(text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_username_signup(p_username text, p_email text, p_ip text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
DECLARE v_username text := lower(regexp_replace(btrim(coalesce(p_username,'')),'^@','')); v_email_key text:=md5(lower(btrim(p_email))); v_reservation text;
BEGIN
 v_reservation:=public.reserve_signup_request(p_email,p_ip);
 IF v_reservation='rate_limit_exceeded' THEN RETURN v_reservation; END IF;
 IF v_username='' THEN RETURN v_reservation; END IF;
 IF NOT private.is_valid_username(v_username) THEN RETURN 'username_invalid'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('username:'||v_username,0));
 IF EXISTS(SELECT 1 FROM public.users WHERE username=v_username)
 OR EXISTS(SELECT 1 FROM private.username_holds WHERE username=v_username AND hold_until>now() AND email_key IS DISTINCT FROM v_email_key) THEN RETURN 'username_taken'; END IF;
 IF v_reservation='cooldown' THEN RETURN 'cooldown'; END IF;
 INSERT INTO private.username_holds(username,email_key,hold_until) VALUES(v_username,v_email_key,now()+interval '10 minutes')
 ON CONFLICT(username) DO UPDATE SET owner_id=null,email_key=excluded.email_key,hold_until=excluded.hold_until;
 RETURN 'reserved';
END;
$function$
;

COMMENT ON FUNCTION public.reserve_identifier_login(text,text) IS
 'Service-only login admission: 30/IP/minute and 10/account+IP/ten minutes across email, username and @username aliases. Returns allowed=false with no email when blocked; denials preserve preceding counter writes on transaction commit. Trusted IP must come from the Edge. Does not verify passwords or create sessions.';
COMMENT ON FUNCTION public.reserve_signup_request(text,text) IS
 'Service-only signup admission: consumes 20/IP/minute, 5/email/minute and 1/email/minute confirmation cooldown. Returns reserved, cooldown or rate_limit_exceeded without throwing for expected denials, preserving preceding counters.';
COMMENT ON FUNCTION public.reserve_username_signup(text,text,text) IS
 'Service-only signup admission and ten-minute optional username reservation. Returns reserved, cooldown, rate_limit_exceeded, username_invalid or username_taken; blocked requests do not create a username hold. Completed usernames remain in public.users.';
NOTIFY pgrst,'reload schema';
