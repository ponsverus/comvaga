import { supabase } from '../../../shared/api/supabase';
import { withAuthRetry } from '../../../shared/lib/auth/authSession';

function newStableRowId() {
  return globalThis.crypto.randomUUID();
}

export async function insertWithStableId(table, payload, ms, label) {
  const stablePayload = { id: payload.id || newStableRowId(), ...payload };
  const { error } = await withAuthRetry(
    () => supabase.from(table).insert([stablePayload]),
    ms,
    label
  );

  if (!error) return stablePayload.id;

  if (error.code === '23505') {
    const { data: existing, error: lookupError } = await withAuthRetry(
      () => supabase.from(table).select('id').eq('id', stablePayload.id).maybeSingle(),
      ms,
      `${label}:confirm`
    );
    if (!lookupError && existing?.id === stablePayload.id) return stablePayload.id;
  }

  throw error;
}
