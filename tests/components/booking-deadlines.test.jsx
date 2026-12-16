import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import BookingsSection from '../../src/pages/clientArea/components/BookingsSection';
import AppointmentsSection from '../../src/pages/dashboard/sections/AppointmentsSection';

const { fetchOfficialDate } = vi.hoisted(() => ({ fetchOfficialDate: vi.fn() }));
vi.mock('../../src/shared/lib/date/officialClock', async (importOriginal) => ({ ...await importOriginal(), fetchOfficialDate }));
vi.mock('../../src/shared/api/supabase', () => ({ supabase: {} }));
vi.mock('../../src/feedback/useFeedback', () => ({ useFeedback: () => null }));
vi.mock('../../src/features/appointments/appointmentPdf', () => ({
  loadHistoryPdfRenderer: async () => null,
  createHistoryPdfFile: vi.fn(),
  shareHistoryPdf: vi.fn(),
}));

const date = '2026-12-09';
const booking = {
  id: 'booking',
  date,
  status: 'scheduled',
  start_time: '15:00:00',
  end_time: '15:30:00',
};
const cancelButton = () => screen.queryByRole('button', { name: 'Cancelar' });
const completeButton = () => screen.queryByRole('button', { name: 'Confirmar atendimento' });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${date}T17:59:59Z`));
});
afterEach(() => vi.useRealTimers());

it('retira o cancelamento do cliente assim que o agendamento inicia', async () => {
  fetchOfficialDate.mockResolvedValue({ ts: `${date}T14:59:59.000000` });
  await act(async () => {
    render(<BookingsSection groups={{ open: [booking], canceled: [], completed: [] }} reviewsByBooking={{}} />);
  });
  expect(cancelButton()).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(999));
  expect(cancelButton()).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1));
  expect(cancelButton()).toBeNull();
});

it('libera concluir no início e retira apenas o cancelamento no fim', () => {
  render(<AppointmentsSection
    appointmentsByProfessional={[{ pid: 'professional', items: [booking] }]}
    today={date}
    serverNow={{ ts: `${date}T14:59:59.500123`, receivedAt: Date.now() }}
  />);
  expect(cancelButton()).toBeInTheDocument();
  expect(completeButton()).toBeNull();
  act(() => vi.advanceTimersByTime(499));
  expect(completeButton()).toBeNull();
  act(() => vi.advanceTimersByTime(1));
  expect(cancelButton()).toBeInTheDocument();
  expect(completeButton()).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(30 * 60 * 1000 - 1));
  expect(cancelButton()).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1));
  expect(cancelButton()).toBeNull();
  expect(completeButton()).toBeInTheDocument();
});
