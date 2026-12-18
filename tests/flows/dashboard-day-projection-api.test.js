import { beforeEach, expect, it, vi } from 'vitest';
import { fetchDashboardDayProjection } from '../../src/pages/dashboard/api/dashboardReportingApi';
import { supabase } from '../../src/shared/api/supabase';
import { withAuthRetry } from '../../src/shared/lib/auth/authSession';

vi.mock('../../src/shared/api/supabase', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('../../src/shared/lib/auth/authSession', () => ({ withAuthRetry: vi.fn((request) => request()) }));
const args = { businessId: 'business', dateISO: '2026-12-22', professionalId: 'professional' };
const payload = () => ({
  date: args.dateISO,
  day_schedule: { date: args.dateISO, total_minutes: 0, idle_minutes: 0, occupied_minutes: 0, reserved_time_percent: 0, valid_appointments: 0, canceled_appointments: 0, by_professional: [] },
  projected_revenue_metrics: { date: args.dateISO, total_appointments: 0, projected_revenue: 0, average_ticket: 0, by_professional: [] },
});
beforeEach(() => vi.clearAllMocks());

it('accepts confirmed zero totals and scopes the date query to the business and professional', async () => {
  supabase.rpc.mockResolvedValue({ data: payload(), error: null });
  const controller = new AbortController();
  const result = await fetchDashboardDayProjection({ ...args, signal: controller.signal });
  expect(result.dayScheduleMetrics.day_schedule.date).toBe(args.dateISO);
  expect(result.projectedRevenueMetrics.projected_revenue_metrics.projected_revenue).toBe(0);
  expect(supabase.rpc).toHaveBeenCalledWith('get_dashboard_day_projection', { p_business_id: 'business', p_date: args.dateISO, p_professional_id: 'professional' });
  expect(withAuthRetry).toHaveBeenLastCalledWith(expect.any(Function), 7000, 'dashboard-day-projection', controller.signal);
});

it.each([null, undefined, {}, { error: 'unauthorized' }, { date: args.dateISO }])('rejects unconfirmed responses %j', async (data) => {
  supabase.rpc.mockResolvedValue({ data, error: null });
  await expect(fetchDashboardDayProjection(args)).rejects.toThrow();
});

it('rejects mixed dates or missing numeric aggregates instead of displaying false zeros', async () => {
  const data = payload();
  data.projected_revenue_metrics.date = '2026-12-21';
  supabase.rpc.mockResolvedValue({ data, error: null });
  await expect(fetchDashboardDayProjection(args)).rejects.toThrow('dashboard_day_projection_unconfirmed');
  data.projected_revenue_metrics.date = args.dateISO;
  delete data.day_schedule.occupied_minutes;
  await expect(fetchDashboardDayProjection(args)).rejects.toThrow('dashboard_day_projection_unconfirmed');
});

it('propagates query errors without treating the old data as a new result', async () => {
  const error = new Error('connection failed');
  supabase.rpc.mockResolvedValue({ data: payload(), error });
  await expect(fetchDashboardDayProjection(args)).rejects.toBe(error);
});
