import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BOOKING_WINDOW_DAYS } from '../../src/shared/lib/date/bookingWindow.js';
import { createPostgresClient } from './notification-test-client.mjs';

// This fixture must never run against the application database.
assert.equal(new URL(process.env.TEST_DATABASE_URL).pathname, '/comvaga_storage_test_booking');
const db = createPostgresClient('comvaga_storage_test');
const migration = await readFile(new URL('../../supabase/migrations/20261231182105_centralize_booking_window.sql', import.meta.url), 'utf8');
const professional = '00000000-0000-4000-8000-000000000001';
const business = '00000000-0000-4000-8000-000000000002';
const today = "(now() at time zone 'America/Sao_Paulo')::date";

await db.exec(`
  CREATE SCHEMA private;
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
  END $$;
  CREATE TABLE public.professionals (id uuid PRIMARY KEY, business_id uuid, status text);
  CREATE TABLE public.professional_availability (professional_id uuid, day_of_week int,
    is_active boolean, start_time time, end_time time, break_start_time time, break_end_time time);
  CREATE TABLE public.appointments (id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    professional_id uuid, date date, status text, start_time time, end_time time, note text);
  INSERT INTO public.professionals VALUES ('${professional}', '${business}', 'active');
  INSERT INTO public.professional_availability
    SELECT '${professional}', day, true, '09:00', '11:00', null, null FROM generate_series(0,6) day;
  CREATE FUNCTION private.enforce_public_rate_limit(text,int,int,text) RETURNS void LANGUAGE plpgsql
    AS $$ BEGIN RETURN; END $$;
  CREATE FUNCTION private.get_dashboard_actor_scope(uuid)
    RETURNS TABLE(is_owner boolean, actor_professional_id uuid) LANGUAGE sql STABLE AS $$
    SELECT true, NULL::uuid WHERE $1 = '${business}'::uuid
      AND current_setting('fixture.actor', true) IS DISTINCT FROM 'denied'
    $$;
  CREATE FUNCTION private.now_sp_payload(text) RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('date', ${today}) $$;
  CREATE FUNCTION private.get_day_schedule_core(uuid,date,uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('date',$2) $$;
  CREATE FUNCTION private.get_projected_revenue_core(uuid,date,uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('date',$2) $$;
  -- Existing signatures and grants, to ensure CREATE OR REPLACE preserves identity and access.
  CREATE FUNCTION public.check_appointment_not_expired() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public' AS $$ BEGIN RETURN NEW; END $$;
  CREATE FUNCTION public.get_booking_slots(p_professional_id uuid, p_date date, p_service_minutes integer,
    p_margin_minutes integer DEFAULT 5, p_mode text DEFAULT 'all')
    RETURNS TABLE(start_time timestamptz, end_time timestamptz, label text, is_heat boolean, is_lightning boolean)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'private' SET statement_timeout TO '4s'
    AS $$ BEGIN RETURN; END $$;
  CREATE FUNCTION public.get_dashboard_day_projection(p_business_id uuid, p_date date, p_professional_id uuid DEFAULT NULL)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'private' SET statement_timeout TO '5s'
    AS $$ SELECT '{}'::jsonb $$;
  REVOKE ALL ON FUNCTION public.check_appointment_not_expired() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.check_appointment_not_expired() TO service_role;
  REVOKE ALL ON FUNCTION public.get_booking_slots(uuid,date,integer,integer,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.get_booking_slots(uuid,date,integer,integer,text) TO anon, authenticated, service_role;
  REVOKE ALL ON FUNCTION public.get_dashboard_day_projection(uuid,date,uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.get_dashboard_day_projection(uuid,date,uuid) TO service_role, authenticated;
`);
await db.exec(`CREATE TRIGGER trg_check_appointment_not_expired BEFORE INSERT OR UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.check_appointment_not_expired()`);
const metadata = async () => (await db.query(`SELECT oid, proname, proacl::text, proowner, proconfig, prosecdef, provolatile
  FROM pg_proc WHERE oid IN ('public.check_appointment_not_expired()'::regprocedure,
    'public.get_booking_slots(uuid,date,integer,integer,text)'::regprocedure,
    'public.get_dashboard_day_projection(uuid,date,uuid)'::regprocedure) ORDER BY oid`)).rows;
const before = await metadata();
await db.exec(migration);
assert.deepEqual(await metadata(), before);

const scalar = async (sql) => Object.values((await db.query(sql)).rows[0])[0];
const slots = (days) => scalar(`SELECT count(*) FROM public.get_booking_slots('${professional}', ${today} + ${days}, 30)`);
const projection = (days) => `public.get_dashboard_day_projection('${business}', ${today} + ${days})`;
const insert = (days, status = 'scheduled') => `INSERT INTO public.appointments
  (professional_id,date,status,start_time,end_time) VALUES ('${professional}', ${today} + ${days}, '${status}', '09:00', '09:30')`;

assert.equal(await scalar('SELECT private.booking_window_days()'), BOOKING_WINDOW_DAYS);
for (const role of ['anon', 'authenticated', 'service_role']) {
  assert.equal(await scalar(`SELECT has_function_privilege('${role}', 'private.booking_window_days()', 'EXECUTE')`), false);
}
assert.equal(await scalar(`SELECT NOT prosecdef AND provolatile = 'i' FROM pg_proc WHERE oid = 'private.booking_window_days()'::regprocedure`), true);

async function checkWindow(days) {
  assert.ok(await slots(days) > 0);
  assert.equal(await slots(days + 1), 0);
  assert.equal(await slots(-1), 0);
  assert.equal(await scalar(`SELECT (${projection(days)}->>'date')::date = ${today} + ${days}`), true);
  await assert.rejects(() => db.exec(`SELECT ${projection(days + 1)}`), /invalid_projection_date/);
  await assert.rejects(() => db.exec(`SELECT ${projection(-1)}`), /invalid_projection_date/);
  await db.exec(insert(days));
  await assert.rejects(() => db.exec(insert(days + 1)), new RegExp(`booking_date_outside_window[\\s\\S]*up to ${days} days ahead`));
  await db.exec(insert(days + 1, 'canceled_client'));
  await assert.rejects(() => db.exec(`UPDATE public.appointments SET status = 'scheduled'
    WHERE date = ${today} + ${days + 1}`), /booking_date_outside_window/);
  await assert.rejects(() => db.exec(`UPDATE public.appointments SET date = ${today} + ${days + 1}
    WHERE status = 'scheduled' AND date = ${today} + ${days}`), /booking_date_outside_window/);
}
await checkWindow(BOOKING_WINDOW_DAYS);
await assert.rejects(() => db.exec(`SET fixture.actor = 'denied'; SELECT ${projection(1)}`), /unauthorized/);

// Change only the shared policy in the disposable DB. All three consumers and the
// exception hint must follow it, while existing appointments can still be maintained.
await db.exec(`CREATE OR REPLACE FUNCTION private.booking_window_days() RETURNS integer
  LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path TO '' AS $$ SELECT 7 $$`);
await checkWindow(7);
await db.exec(`UPDATE public.appointments SET note = 'preserved' WHERE date = ${today} + ${BOOKING_WINDOW_DAYS};
  UPDATE public.appointments SET status = 'canceled_client' WHERE date = ${today} + ${BOOKING_WINDOW_DAYS}`);
assert.equal(await scalar(`SELECT count(*) FROM public.appointments WHERE date = ${today} + ${BOOKING_WINDOW_DAYS}
  AND note = 'preserved' AND status = 'canceled_client'`), 1);
console.log('PASS: shared booking window, frontend/SQL parity, cutoff boundaries, permissions, changed limit, and existing appointment maintenance.');
