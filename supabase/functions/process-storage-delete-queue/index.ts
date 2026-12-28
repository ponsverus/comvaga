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
  try {
    const result = await processStorageDeletes({ url, key, secret, rpc: async (name, args) => {
      const { data, error } = await supabase.rpc(name, args);
      if (error) throw error;
      return data;
    } });
    console.log('Storage deletion run:', result);
    return Response.json(result);
  } catch (error) {
    console.error('Storage deletion run interrupted:', error);
    return Response.json({ error: 'storage_worker_failed' }, { status: 500 });
  }
});
