import { act, fireEvent, renderHook, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { ptBR } from '../../src/feedback/messages/ptBR.js';
import { useFeedback } from '../../src/feedback/useFeedback';
import { useClientActivity } from '../../src/pages/clientArea/hooks/useClientActivity';
import { useDashboardMutations } from '../../src/pages/dashboard/hooks/useDashboardMutations';

const clientApi = vi.hoisted(() => ({ cancelClientAppointment: vi.fn(), fetchClientAppointments: vi.fn() }));
const dashboardApi = vi.hoisted(() => ({
  cancelProfessionalAppointment: vi.fn(), completeAppointmentProfessional: vi.fn(),
  insertService: vi.fn(), deletePartnerProfessional: vi.fn(), updateBusinessInfo: vi.fn(),
}));

vi.mock('../../src/shared/api/supabase', () => ({ supabase: {} }));
vi.mock('../../src/pages/clientArea/api/clientAreaApi', () => clientApi);
vi.mock('../../src/pages/dashboard/api/dashboardAppointmentsApi', () => ({
  cancelProfessionalAppointment: dashboardApi.cancelProfessionalAppointment,
  completeAppointmentProfessional: dashboardApi.completeAppointmentProfessional,
}));
vi.mock('../../src/pages/dashboard/api/dashboardServicesApi', () => ({
  insertService: dashboardApi.insertService,
}));
vi.mock('../../src/pages/dashboard/api/dashboardProfessionalsApi', () => ({
  deletePartnerProfessional: dashboardApi.deletePartnerProfessional,
}));
vi.mock('../../src/pages/dashboard/api/dashboardBusinessApi', () => ({
  updateBusinessInfo: dashboardApi.updateBusinessInfo,
}));

const appointment = { id: 'booking', professional_id: 'professional', status: 'scheduled' };
const proceed = async () => true;
const noop = () => {};
const { alerts } = ptBR;
const refreshTargets = alerts.action_refresh_targets;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

async function showRefreshWarning(successTitle) {
  const success = await screen.findByRole('dialog', { name: successTitle });
  fireEvent.click(await within(success).findByRole('button', { name: 'Próxima' }));
  return screen.findByRole('dialog', { name: alerts.action_refresh_failed.title });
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

  await act(() => result.current.applyInitialAppointments([appointment]));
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

  const title = readSucceeded ? alerts.action_refresh_succeeded.title : alerts.action_refresh_retry_failed.title;
  const retryResult = await screen.findByRole('dialog', { name: title });
  if (!readSucceeded) {
    const body = alerts.action_refresh_retry_failed.body.replace('{data}', refreshTargets.appointments);
    expect(within(retryResult).getByText(body)).toBeVisible();
  }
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
  expect(within(warning).getByText(alerts.action_refresh_failed.body.replace('{data}', refreshTargets.appointments))).toBeVisible();
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(await within(warning).findByRole('button', { name: 'Próxima' }));
  const success = await screen.findByRole('dialog', { name: alerts.action_refresh_succeeded.title });
  expect(within(success).getByRole('button', { name: 'Anterior' })).toBeEnabled();
  expect(dashboardApi[write]).toHaveBeenCalledOnce();
  expect(reloadAppointments).toHaveBeenCalledTimes(2);
  expect(refreshOverview).toHaveBeenCalledOnce();
  fireEvent.click(within(success).getByRole('button', { name: 'OK' }));
});

function renderDashboardMutations(config) {
  return renderHook(() => {
    const feedback = useFeedback();
    return useDashboardMutations({
      userId: 'owner',
      business: { id: 'business', owner_id: 'owner' },
      businessGroup: 'classes',
      refreshAfterAction: feedback.refreshAfterAction,
      uiConfirm: proceed,
      uiAlert: (key, _, params) => feedback.showMessage(key, params),
      checkProfessionalAccess: proceed,
      setShowNewService: noop,
      setEditingServiceId: noop,
      setFormService: noop,
      ...config,
    });
  }, { wrapper: FeedbackProvider });
}

it.each(['written and loaded', 'written but not loaded', 'rejected'])(
  'distingue o resultado de salvar uma nova aula do resultado da recarga (%s)', async (outcome) => {
    if (outcome === 'rejected') dashboardApi.insertService.mockRejectedValueOnce(new Error('Falha ao salvar'));
    const reloadServices = vi.fn().mockResolvedValue(true);
    if (outcome === 'written but not loaded') reloadServices.mockRejectedValueOnce(new Error('Falha na consulta'));
    const { result } = renderDashboardMutations({
      reloadServices,
      formService: { name: 'Piano', duration_minutes: '30', price: '50', professional_id: 'p1' },
    });
    await act(() => result.current.createService({ preventDefault: noop }));

    if (outcome === 'written but not loaded') {
      const warning = await showRefreshWarning('Aula criada');
      expect(within(warning).getByText(alerts.action_refresh_failed.body.replace('{data}', refreshTargets.catalog.classes))).toBeVisible();
      fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
      fireEvent.click(await within(warning).findByRole('button', { name: 'Próxima' }));
      expect(await screen.findByRole('dialog', { name: alerts.action_refresh_succeeded.title })).toBeVisible();
      expect(reloadServices).toHaveBeenCalledTimes(2);
    } else {
      const dialog = await screen.findByRole('dialog', { name: outcome === 'rejected' ? /Erro/ : 'Aula criada' });
      expect(within(dialog).queryByRole('button', { name: 'Próxima' })).not.toBeInTheDocument();
      expect(reloadServices).toHaveBeenCalledTimes(outcome === 'rejected' ? 0 : 1);
    }

    expect(dashboardApi.insertService).toHaveBeenCalledOnce();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'OK' }));
  },
);

it('repete só a recarga que falhou após excluir um profissional', async () => {
  const reloadProfessionals = vi.fn().mockResolvedValue([{ id: 'remaining', status: 'inactive' }, { id: 'pending', status: 'pending' }]);
  const reloadServices = vi.fn().mockRejectedValueOnce(new Error('Falha na consulta')).mockResolvedValue(true);
  const { result } = renderDashboardMutations({ reloadProfessionals, reloadServices });
  await act(() => result.current.deleteProfessional({ id: 'removed' }));

  const warning = await showRefreshWarning('Profissional excluído');
  expect(within(warning).getByText(alerts.action_refresh_failed.body.replace('{data}', refreshTargets.catalog.classes))).toBeVisible();
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(await within(warning).findByRole('button', { name: 'Próxima' }));
  const success = await screen.findByRole('dialog', { name: alerts.action_refresh_succeeded.title });
  expect(dashboardApi.deletePartnerProfessional).toHaveBeenCalledOnce();
  expect(reloadProfessionals).toHaveBeenCalledOnce();
  expect(reloadServices).toHaveBeenCalledTimes(2);
  expect(reloadServices).toHaveBeenLastCalledWith('business', ['remaining'], expect.any(Function));
  fireEvent.click(within(success).getByRole('button', { name: 'OK' }));
});

it('mantém o retorno de salvamento ao fechar o formulário de dados do negócio', async () => {
  const reloadBusiness = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const { result } = renderDashboardMutations({
    reloadBusiness,
    formInfo: { name: 'Negócio', phone: '' },
  });
  await act(async () => expect(await result.current.saveBusinessInfo()).toBe(true));

  const warning = await showRefreshWarning('Salvo');
  expect(within(warning).getByText(alerts.action_refresh_failed.body.replace('{data}', refreshTargets.business))).toBeVisible();
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(await within(warning).findByRole('button', { name: 'Próxima' }));
  const success = await screen.findByRole('dialog', { name: alerts.action_refresh_succeeded.title });
  expect(dashboardApi.updateBusinessInfo).toHaveBeenCalledOnce();
  expect(reloadBusiness).toHaveBeenCalledTimes(2);
  fireEvent.click(within(success).getByRole('button', { name: 'OK' }));
});

it('mantém em silêncio a nova tentativa descartada de atualizar os dados do negócio', async () => {
  const staleRetry = Promise.withResolvers();
  const reloadBusiness = vi.fn().mockResolvedValueOnce(false).mockReturnValueOnce(staleRetry.promise);
  const { result } = renderDashboardMutations({ reloadBusiness, formInfo: { name: 'Negócio', phone: '' } });
  await act(async () => expect(await result.current.saveBusinessInfo()).toBe(true));

  const warning = await showRefreshWarning('Salvo');
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(within(warning).getByRole('button', { name: 'Fechar', exact: true }));
  await act(async () => staleRetry.resolve(null));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(dashboardApi.updateBusinessInfo).toHaveBeenCalledOnce();
  expect(reloadBusiness).toHaveBeenCalledTimes(2);
});

it('pede nova consulta quando o salvamento foi confirmado mas a recarga termina sem retorno', async () => {
  const reloadBusiness = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(true);
  const { result } = renderDashboardMutations({ reloadBusiness, formInfo: { name: 'Negócio', phone: '' } });
  await act(async () => expect(await result.current.saveBusinessInfo()).toBe(true));

  const warning = await showRefreshWarning('Salvo');
  expect(within(warning).getByText(alerts.refresh_unconfirmed.body)).toBeVisible();
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(await within(warning).findByRole('button', { name: 'Próxima' }));
  const success = await screen.findByRole('dialog', { name: alerts.action_refresh_succeeded.title });
  expect(dashboardApi.updateBusinessInfo).toHaveBeenCalledOnce();
  expect(reloadBusiness).toHaveBeenCalledTimes(2);
  fireEvent.click(within(success).getByRole('button', { name: 'OK' }));
});
