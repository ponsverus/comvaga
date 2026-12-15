import { supabase } from '../../api/supabase';
import { isAuthSessionError, withAuthRetry } from '../auth/authSession';
import { isRateLimitError } from '../errors/errorUtils';

export const NOW_RPC_SEQUENCE = ['now_sp', 'now_sp_fallback'];

export function createOfficialClock(sample) {
  const { ts, receivedAt } = sample ?? {};
  if (typeof ts !== 'string' || !Number.isFinite(receivedAt)) return null;

  // The RPC returns São Paulo wall time without an offset. Preserve its
  // milliseconds and use UTC arithmetic regardless of the browser's zone.
  const sampledTime = Date.parse(`${ts.slice(0, 23)}Z`);
  if (!Number.isFinite(sampledTime)) return null;

  return () => sampledTime + Math.max(0, Date.now() - receivedAt);
}

export async function fetchOfficialDate(rpcNames = NOW_RPC_SEQUENCE) {
  const { payload, rpcName } = await fetchOfficialDatePayload(
    rpcNames,
    (name) => withAuthRetry(() => supabase.rpc(name), 6000, `official-date:${name}`)
  );
  return { ...payload, source: payload.source || rpcName };
}

export async function fetchOfficialDatePayload(rpcNames, request) {
  let lastError = null;

  for (const rpcName of rpcNames) {
    try {
      const { data, error } = await request(rpcName);
      if (error) {
        lastError = error;
      } else {
        const payload = data?.[0] ?? data;
        if (payload?.date) return { payload, rpcName };
        lastError = new Error(`${rpcName} vazio`);
      }
    } catch (error) {
      lastError = error;
    }

    if (isAuthSessionError(lastError) || isRateLimitError(lastError)) break;
  }

  throw lastError || new Error('Falha ao obter horario oficial');
}
