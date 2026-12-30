import { parseRetryAfter } from './retry-after.ts';
import { createAdminClient } from './supabase.ts';

const PAGE_SIZE = 100;
const MAX_PAGES_BY_MODE = { interactive: 5, worker: 100 } as const;

export type ChargeLookupMode = keyof typeof MAX_PAGES_BY_MODE;

export type AsaasCharge = {
  id: string;
  subscription: string;
  status: string;
  dueDate: string;
  valueCents?: number;
  invoiceUrl?: string | null;
};

export function todayInSaoPaulo(): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function validCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isDueOpenCharge(charge: AsaasCharge, subscriptionId: string, today: string): boolean {
  return charge.subscription === subscriptionId
    && (charge.status === 'PENDING' || charge.status === 'OVERDUE')
    && validCalendarDate(charge.dueDate)
    && charge.dueDate <= today;
}

export class AsaasChargeRequestError extends Error {
  readonly retryAfterSeconds: number | null;
  constructor(message: string, retryAfterSeconds: number | null = null) { super(message); this.retryAfterSeconds = retryAfterSeconds; }
}
function normalizeCharge(raw: Record<string, unknown>, subscriptionId: string): AsaasCharge {
  if (String(raw?.subscription || '') !== subscriptionId) throw new Error('asaas_charge_subscription_mismatch');
  if (!raw?.id || !raw?.status || !validCalendarDate(raw?.dueDate)) throw new Error('asaas_charge_lookup_invalid_item');
  const value = raw.value == null ? NaN : Number(raw.value);
  return { id: String(raw.id), subscription: subscriptionId, status: String(raw.status).toUpperCase(), dueDate: raw.dueDate,
    valueCents: Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : undefined, invoiceUrl: raw.invoiceUrl as string || null };
}
async function chargeGet(path: string, missingAllowed = false, signal?: AbortSignal, request: typeof fetch = fetch) {
  const apiKey = Deno.env.get('ASAAS_API_KEY');
  if (!apiKey) throw new Error('missing_asaas_api_key');
  const baseUrl = Deno.env.get('ASAAS_BASE_URL')?.trim().replace(/\/+$/, '');
  if (!baseUrl) throw new Error('missing_asaas_base_url');
  const response = await request(`${baseUrl}${path}`, {
    headers: { access_token: apiKey, accept: 'application/json', 'User-Agent': 'Comvaga/1.0' }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
  });
  if (missingAllowed && response.status === 404) { await response.body?.cancel(); return null; }
  if (!response.ok) {
    const delay = response.status === 429 ? Math.max(60, parseRetryAfter(response.headers.get('Retry-After'))
      ?? (Number(response.headers.get('RateLimit-Reset')) || 60)) : null;
    await response.body?.cancel();
    throw new AsaasChargeRequestError(`asaas_charge_lookup_failed_${response.status}`, delay);
  }
  return response.json();
}
export async function listAsaasChargePage(subscriptionId: string, offset: number, signal?: AbortSignal, request: typeof fetch = fetch): Promise<{ charges: AsaasCharge[]; hasMore: boolean }> {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset % PAGE_SIZE !== 0) throw new Error('invalid_charge_offset');
  const query = new URLSearchParams({ subscription: subscriptionId, limit: String(PAGE_SIZE), offset: String(offset) });
  const body = await chargeGet(`/payments?${query}`, false, signal, request);
  if (!Array.isArray(body?.data) || typeof body?.hasMore !== 'boolean') throw new Error('asaas_charge_lookup_invalid_response');
  if (body.hasMore && body.data.length !== PAGE_SIZE) throw new Error('asaas_charge_lookup_incomplete_page');
  return { charges: body.data.map((raw: Record<string, unknown>) => normalizeCharge(raw, subscriptionId)), hasMore: body.hasMore as boolean };
}
export async function readAsaasCharge(paymentId: string, subscriptionId: string, signal?: AbortSignal, request: typeof fetch = fetch): Promise<AsaasCharge | null> {
  const body = await chargeGet(`/payments/${encodeURIComponent(paymentId)}`, true, signal, request);
  if (body === null) return null;
  const charge = normalizeCharge(body, subscriptionId);
  if (charge.id !== paymentId) throw new Error('asaas_charge_identity_mismatch');
  return charge;
}
export async function listAsaasSubscriptionCharges(subscriptionId: string, mode: ChargeLookupMode = 'interactive', signal?: AbortSignal, request: typeof fetch = fetch): Promise<AsaasCharge[]> {
  const charges: AsaasCharge[] = [];
  for (let page = 0; page < MAX_PAGES_BY_MODE[mode]; page++) {
    const result = await listAsaasChargePage(subscriptionId, page * PAGE_SIZE, signal, request);
    charges.push(...result.charges);
    if (!result.hasMore) return charges;
  }
  throw new Error('asaas_charge_lookup_too_many_pages');
}

type AdminClient = ReturnType<typeof createAdminClient>;

export async function reconcileAsaasSubscriptionCharges(
  admin: AdminClient,
  businessId: string,
  subscriptionId: string,
  listedCharges?: AsaasCharge[],
  mode: ChargeLookupMode = 'interactive',
  signal?: AbortSignal,
  request: typeof fetch = fetch,
): Promise<AsaasCharge[]> {
  const charges = listedCharges ?? await listAsaasSubscriptionCharges(subscriptionId, mode, signal, request);
  const { error } = await admin.rpc('reconcile_billing_charges', {
    p_business_id: businessId,
    p_provider_subscription_id: subscriptionId,
    p_charges: charges,
  });
  if (error) throw error;
  return charges;
}
