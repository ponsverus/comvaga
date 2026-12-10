import { act, fireEvent, renderHook, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { useFeedback } from '../../src/feedback/useFeedback';
import { useClientActivity } from '../../src/pages/clientArea/useClientActivity';
import { useDashboardMutations } from '../../src/pages/dashboard/hooks/useDashboardMutations';

const clientApi = vi.hoisted(() => ({ cancelClientAppointment: vi.fn(), fetchClientAppointments: vi.fn() }));
const dashboardApi = vi.hoisted(() => ({
  cancelProfessionalAppointment: vi.fn(), completeAppointmentProfessional: vi.fn(),
}));

vi.mock('../../src/supabase', () => ({ supabase: {} }));
vi.mock('../../src/pages/clientArea/api/clientAreaApi', () => clientApi);
vi.mock('../../src/pages/dashboard/api/dashboardApi', () => dashboardApi);

const appointment = { id: 'booking', professional_id: 'professional', status: 'scheduled' };
const proceed = async () => true;
const noop = () => {};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

async function showRefreshWarning(successTitle) {
  const success = await screen.findByRole('dialog', { name: successTitle });
  fireEvent.click(await within(success).findByRole('button', { name: 'Próxima' }));
  return screen.findByRole('dialog', { name: 'Atualização pendente' });
}

it.each([true, false])('mantém o cancelamento e mostra o resultado da nova leitura depois de fechar (%s)', async (readSucceeded) => {
  let finishRetry;
  clientApi.cancelClientAppointment.mockResolvedValue(undefined);
  clientApi.fetchClientAppointments.mockRejectedValueOnce(new Error('consulta indisponível'))
    .mockImplementationOnce(() => new Promise((resolve, reject) => {
      finishRetry = () => readSucceeded
        ? resolve([{ ...appointment, status: 'canceled_by_client' }])
        : reject(new Error('consulta indisponível'));
    }));

  const { result } = renderHook(() => {
    const feedback = useFeedback();
    return useClientActivity({ clientId: 'client', feedback, uiConfirm: proceed, uiAlert: noop });
  }, { wrapper: FeedbackProvider });

  await act(() => result.current.applyInitialRows([appointment], [], () => true));
  await act(() => result.current.cancelAppointment(appointment.id));
  expect(result.current.appointmentsByStatus.open).toEqual([]);
  expect(result.current.appointmentsByStatus.canceled[0].status).toBe('canceled_by_client');

  const warning = await showRefreshWarning('Agendamento cancelado');
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  const busy = within(warning).getByRole('button', { name: 'Carregando...' });
  expect(busy).toBeDisabled();
  fireEvent.click(busy);
  fireEvent.click(within(warning).getByRole('button', { name: 'Fechar', exact: true }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await act(async () => finishRetry());

  const title = readSucceeded ? 'Dados atualizados' : 'Atualização pendente';
  const retryResult = await screen.findByRole('dialog', { name: title });
  if (!readSucceeded) expect(within(retryResult).getByText(/Ainda não foi possível atualizar/)).toBeVisible();
  expect(within(retryResult).queryByRole('button', { name: 'Anterior' })).not.toBeInTheDocument();
  expect(result.current.appointmentsByStatus.canceled[0].id).toBe(appointment.id);
  expect(clientApi.cancelClientAppointment).toHaveBeenCalledOnce();
  expect(clientApi.fetchClientAppointments).toHaveBeenCalledTimes(2);
  fireEvent.click(within(retryResult).getByRole('button', { name: readSucceeded ? 'OK' : 'Fechar', exact: true }));
});

it.each([
  ['confirmAppointment', 'completeAppointmentProfessional', 'completed', 'Concluído'],
  ['cancelAppointment', 'cancelProfessionalAppointment', 'canceled_by_professional', 'Agendamento cancelado'],
])('atualiza o status confirmado e pagina uma nova leitura do painel em %s', async (method, write, status, title) => {
  dashboardApi[write].mockResolvedValue(undefined);
  const applyAppointmentStatus = vi.fn();
  const reloadAppointments = vi.fn().mockRejectedValueOnce(new Error('consulta indisponível')).mockResolvedValueOnce(true);
  const refreshOverview = vi.fn().mockResolvedValue(true);
  const { result } = renderHook(() => {
    const feedback = useFeedback();
    return useDashboardMutations({
      userId: 'owner', business: { id: 'business' }, applyAppointmentStatus,
      refreshAfterAction: feedback.refreshAfterAction, reloadAppointments, refreshOverview,
      checkProfessionalAccess: proceed, uiConfirm: proceed, uiAlert: feedback.showMessage,
    });
  }, { wrapper: FeedbackProvider });

  await act(() => result.current[method](appointment));
  expect(applyAppointmentStatus).toHaveBeenCalledExactlyOnceWith(appointment.id, status);
  const warning = await showRefreshWarning(title);
  expect(within(warning).getByText(/Houve um erro ao atualizar a lista de agendamentos/)).toBeVisible();
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(await within(warning).findByRole('button', { name: 'Próxima' }));
  const success = await screen.findByRole('dialog', { name: 'Dados atualizados' });
  expect(within(success).getByRole('button', { name: 'Anterior' })).toBeEnabled();
  expect(dashboardApi[write]).toHaveBeenCalledOnce();
  expect(reloadAppointments).toHaveBeenCalledTimes(2);
  expect(refreshOverview).toHaveBeenCalledOnce();
  fireEvent.click(within(success).getByRole('button', { name: 'OK' }));
});
