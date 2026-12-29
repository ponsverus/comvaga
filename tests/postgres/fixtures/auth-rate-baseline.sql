-- Published pre-change Auth admission functions.
CREATE OR REPLACE FUNCTION private.check_rate_limit(p_action text, p_actor_key text, p_limit integer, p_window_seconds integer, p_message text DEFAULT 'Rate limit exceeded. Try again later.'::text, p_timezone text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
declare
  v_window_start timestamptz;
  v_attempts integer;
begin
  if p_actor_key is null or btrim(p_actor_key) = '' then
    raise exception 'rate_limit_actor_missing';
  end if;

  if p_limit is null or p_limit < 1 or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'rate_limit_config_invalid';
  end if;

  if p_timezone is not null and p_window_seconds = 86400 then
    v_window_start := date_trunc('day', now() at time zone p_timezone) at time zone p_timezone;
  else
    v_window_start := to_timestamp(
      floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
    );
  end if;

  insert into private.rate_limits as rl (action, actor_key, window_start, attempts, updated_at)
  values (p_action, p_actor_key, v_window_start, 1, now())
  on conflict (action, actor_key, window_start)
  do update set
    attempts = rl.attempts + 1,
    updated_at = now()
  returning attempts into v_attempts;

  if v_attempts > p_limit then
    raise sqlstate 'PGRST' using
      message = json_build_object(
        'code', 'RATE_LIMIT_EXCEEDED',
        'message', p_message,
        'details', null,
        'hint', null
      )::text,
      detail = json_build_object(
        'status', 429,
        'status_text', 'Too Many Requests',
        'headers', json_build_object()
      )::text;
  end if;
end;
$function$
;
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
 PERFORM private.check_rate_limit('identifier_login_ip',md5(coalesce(v_ip,'unknown')),30,60);
 IF left(v_identifier,1)='@' OR strpos(v_identifier,'@')=0 THEN
  v_identifier:=regexp_replace(v_identifier,'^@','');
  SELECT a.id,a.email INTO v_uid,v_email FROM public.users u JOIN auth.users a ON a.id=u.id
    WHERE u.username=v_identifier AND a.deleted_at IS NULL;
 ELSE
  SELECT a.id,a.email INTO v_uid,v_email FROM auth.users a JOIN public.users u ON u.id=a.id
    WHERE lower(a.email)=v_identifier AND a.deleted_at IS NULL;
 END IF;
 -- Keep aliases together within one origin, without blocking other origins for this account.
 PERFORM private.check_rate_limit('identifier_login_account_ip',md5(jsonb_build_array(coalesce(v_uid::text,md5(v_identifier)),coalesce(v_ip,'unknown'))::text),10,600);
 RETURN jsonb_build_object('email',v_email,'ip',coalesce(v_ip,'unknown'));
END;
$function$
;
CREATE OR REPLACE FUNCTION public.reserve_signup_request(p_email text, p_ip text)
 RETURNS boolean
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
  perform private.check_rate_limit('signup_request_ip', pg_catalog.md5(v_ip), 20, 60);
  perform private.check_rate_limit('signup_request_email', v_email_key, 5, 60);

  begin
    perform private.check_rate_limit('signup_confirmation_email', v_email_key, 1, 60);
  exception when sqlstate 'PGRST' then
    return false;
  end;
  return true;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.reserve_username_signup(p_username text, p_email text, p_ip text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
DECLARE v_username text := lower(regexp_replace(btrim(coalesce(p_username,'')),'^@','')); v_email_key text:=md5(lower(btrim(p_email))); v_reserved boolean;
BEGIN
 v_reserved:=public.reserve_signup_request(p_email,p_ip);
 IF v_username='' THEN RETURN CASE WHEN v_reserved THEN 'reserved' ELSE 'cooldown' END; END IF;
 IF NOT private.is_valid_username(v_username) THEN RETURN 'username_invalid'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('username:'||v_username,0));
 IF EXISTS(SELECT 1 FROM public.users WHERE username=v_username)
 OR EXISTS(SELECT 1 FROM private.username_holds WHERE username=v_username AND hold_until>now() AND email_key IS DISTINCT FROM v_email_key) THEN RETURN 'username_taken'; END IF;
 IF NOT v_reserved THEN RETURN 'cooldown'; END IF;
 INSERT INTO private.username_holds(username,email_key,hold_until) VALUES(v_username,v_email_key,now()+interval '10 minutes')
 ON CONFLICT(username) DO UPDATE SET owner_id=null,email_key=excluded.email_key,hold_until=excluded.hold_until;
 RETURN 'reserved';
END;
$function$
;REVOKE ALL ON FUNCTION public.reserve_identifier_login(text,text),public.reserve_signup_request(text,text),public.reserve_username_signup(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_identifier_login(text,text),public.reserve_signup_request(text,text),public.reserve_username_signup(text,text,text) TO service_role;
REVOKE ALL ON FUNCTION private.check_rate_limit(text,text,integer,integer,text,text) FROM PUBLIC,anon,authenticated,service_role;
