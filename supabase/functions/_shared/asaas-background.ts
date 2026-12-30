import { createAdminClient } from './supabase.ts';
/** Per-request admission for scheduled work. Interactive calls retain their existing action reservations. */
export function createBackgroundAsaasFetch(admin: ReturnType<typeof createAdminClient>): typeof fetch {
  return async (input, init) => {
    init?.signal?.throwIfAborted();
    const { data, error } = await admin.rpc('reserve_asaas_background_call');
    if (error) throw error;
    init?.signal?.throwIfAborted();
    if (!data || typeof data.allowed !== 'boolean') throw new Error('asaas_background_admission_invalid');
    if (!data.allowed) {
      if (!Number.isSafeInteger(data.retry_after) || data.retry_after < 1) throw new Error('asaas_background_wait_invalid');
      const pause = new Error('asaas_background_budget_wait') as Error & { retryAfterSeconds: number };
      pause.retryAfterSeconds = data.retry_after;
      throw pause;
    }
    return fetch(input, init);
  };
}
