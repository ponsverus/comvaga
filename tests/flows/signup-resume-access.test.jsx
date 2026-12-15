import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { expect, it, vi } from 'vitest';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import SignupProfessionalResume from '../../src/pages/signup/SignupProfessionalResume';
import { setBusinessPlan } from '../../src/entities/business/businessesApi';
import { completeOwnerBusinessOnboarding, fetchOwnerResumeData } from '../../src/features/businessOnboarding/createBusinessApi';
import { fetchUserAccessProfile } from '../../src/shared/lib/auth/profileAccess';

vi.mock('../../src/entities/business/businessesApi', () => ({ setBusinessPlan: vi.fn() }));
vi.mock('../../src/features/businessOnboarding/createBusinessApi', () => ({
  completeOwnerBusinessOnboarding: vi.fn(),
  fetchOwnerResumeData: vi.fn(),
}));
vi.mock('../../src/shared/lib/auth/profileAccess', () => ({ fetchUserAccessProfile: vi.fn() }));

function DashboardDestination() {
  const { state } = useLocation();
  return <h1>Painel {state.businessId}</h1>;
}

it.each(['retry', 'after closing'])('retoma só a consulta de acesso ao painel (%s)', async (mode) => {
  vi.clearAllMocks();
  const onLogin = vi.fn();
  const user = { id: 'owner' };
  fetchOwnerResumeData.mockResolvedValue({
    userData: { name: 'Ana Costa' },
    businessRows: [{
      id: 'business', name: 'Escola Comvaga', slug: 'escola-comvaga', business_type: 'Escola',
      phone: '11912345678', zip_code: '01234-567', street: 'Rua Um', number: '22',
      neighborhood: 'Centro', city: 'Campinas', state: 'SP',
    }],
  });
  completeOwnerBusinessOnboarding.mockResolvedValue({ data: { business_id: 'business' }, error: null });
  fetchUserAccessProfile.mockResolvedValueOnce(null).mockResolvedValueOnce({
    type: 'professional', onboardingStatus: 'completed', accessState: 'active', professionalRole: 'owner',
  });

  render(
    <MemoryRouter initialEntries={['/retomar']}>
      <FeedbackProvider>
        <Routes>
          <Route path="/retomar" element={<SignupProfessionalResume user={user} onLogin={onLogin} />} />
          <Route path="/dashboard" element={<DashboardDestination />} />
        </Routes>
      </FeedbackProvider>
    </MemoryRouter>,
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Finalizar cadastro' }));
  const warning = await screen.findByRole('dialog', { name: 'Dados do negócio salvos' });
  expect(onLogin).not.toHaveBeenCalled();
  if (mode === 'retry') {
    fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  } else {
    fireEvent.click(within(warning).getByRole('button', { name: 'Fechar', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Acessar o painel' }));
  }

  expect(await screen.findByRole('heading', { name: 'Painel business' })).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(onLogin).toHaveBeenCalledExactlyOnceWith(user, 'professional', 'completed', 'active', 'owner');
  expect(completeOwnerBusinessOnboarding).toHaveBeenCalledOnce();
  expect(setBusinessPlan).toHaveBeenCalledOnce();
  expect(fetchUserAccessProfile).toHaveBeenCalledTimes(2);
});
