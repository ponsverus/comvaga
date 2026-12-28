import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { timingSafeTokenMatch } from '../_shared/security.ts';
import { processStorageDeletes } from './processor.ts';

Deno.serve(async (req: Request) => {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const secret = Deno.env.get('CRON_SECRET');
  if (!url || !key || !secret) return new Response('Server misconfigured', { status: 500 });
  if (!(await timingSafeTokenMatch(req.headers.get('Authorization') || '', `Bearer ${secret}`))) {
    return new Response('Unauthorized', { status: 401 });
  }
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8000) }) },
  });
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw error;
    return data;
  };
  let run: { id: string; claim_token: string } | null = null;
  let dispatchedRunId: string | null = null;
  try {
    const body = await req.json().catch(() => ({}));
    const requestedRun = body?.storage_worker_run_id;
    if (requestedRun != null && (typeof requestedRun !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedRun))) {
      return Response.json({ error: 'invalid_storage_worker_run' }, { status: 400 });
    }
    dispatchedRunId = requestedRun ?? null;
    run = await rpc('begin_storage_worker_run', { p_secret: secret, p_run_id: requestedRun ?? null });
    if (!run) return Response.json({ error: 'storage_worker_run_unavailable' }, { status: 409 });
    const result = await processStorageDeletes({ url, key, secret, rpc });
    const recorded = await rpc('finish_storage_worker_run', {
      p_id: run.id, p_claim: run.claim_token, p_secret: secret, p_result: 'completed', p_summary: result,
    });
    if (!recorded) throw new Error('storage_worker_completion_unconfirmed');
    console.log('Storage deletion run:', { run_id: run.id, ...result });
    return Response.json(result);
  } catch (error) {
    console.error('Storage deletion run interrupted:', { run_id: run?.id ?? dispatchedRunId, error });
    if (run) {
      try {
        await rpc('finish_storage_worker_run', {
          p_id: run.id, p_claim: run.claim_token, p_secret: secret, p_result: 'failed', p_summary: null,
        });
      } catch (recordError) {
        console.error('Storage worker outcome unconfirmed:', { run_id: run.id, error: recordError });
      }
    }
    return Response.json({ error: 'storage_worker_failed' }, { status: 500 });
  }
});
