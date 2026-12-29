import { parseRetryAfter } from '../_shared/retry-after.ts';

type Claim = { id: string; claim_token: string };
type Target = { ready: boolean; bucket: string; path: string; version: string };
type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type Dependencies = { rpc: Rpc; url: string; key: string; secret: string; fetcher?: typeof fetch; now?: () => number };

/** One item at a time: reservations do not consume attempts. The DB fences every result. */
export async function processStorageDeletes({ rpc, url, key, secret, fetcher = fetch, now = Date.now }: Dependencies) {
  const started = now();
  const result = { processed: 0, skipped: 0, recorded: 0, unconfirmed: 0 };
  // Leave room for one complete claim/begin/delete/finish cycle within the request budget.
  while (result.processed < 100 && now() - started < 65_000) {
    const claim = await rpc('claim_storage_delete', { p_secret: secret }) as Claim | null;
    if (!claim) break;
    const args = { p_id: claim.id, p_claim: claim.claim_token, p_secret: secret };
    const target = await rpc('begin_storage_delete', args) as Target | null;
    result.processed++;
    if (!target?.ready) { result.skipped++; continue; }
    let outcome = 'uncertain';
    let status: number | null = null;
    let retryAfterSeconds: number | null = null;
    try {
      // Never fall back to a path-only delete: a replacement logo may reuse the same path.
      const response = await fetcher(`${url.replace(/\/$/, '')}/storage/v1/object/${encodeURIComponent(target.bucket)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: [{ path: target.path, versionId: target.version }] }),
        signal: AbortSignal.timeout(8000),
      });
      status = response.status;
      if (status === 429) retryAfterSeconds = Math.max(60, parseRetryAfter(response.headers.get('Retry-After')) ?? 900);
      outcome = status === 429 ? 'deferred' : response.ok ? 'accepted' : status >= 400 && status <= 599 ? 'http_error' : 'uncertain';
      await response.body?.cancel();
    } catch {
      // A timeout does not prove that the provider rejected or completed the operation.
    }
    try {
      const recorded = await rpc('finish_storage_delete', { ...args, p_outcome: outcome, p_http_status: status, p_retry_after_seconds: retryAfterSeconds });
      if (recorded) result.recorded++;
      else result.unconfirmed++;
    } catch {
      // The lease reconciler will recover an unknown commit, without inventing a failure.
      result.unconfirmed++;
    }
    if (outcome === 'deferred') break;
  }
  return result;
}
