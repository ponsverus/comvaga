import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import SelectPartnerBusiness from '../../src/pages/business/SelectPartnerBusiness.jsx';
import { ptBR } from '../../src/feedback/messages/ptBR.js';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), showMessage: vi.fn() }));
vi.mock('../../src/shared/api/supabase', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('../../src/shared/lib/auth/authSession', () => ({ withAuthRetry: run => run() }));
vi.mock('../../src/feedback/useFeedback', () => ({ useFeedback: () => ({ showMessage: mocks.showMessage }) }));
vi.mock('../../src/pages/business/hooks/usePartnerBusinessSearch', () => ({ usePartnerBusinessSearch: () => ({
  term: 'Fixture', searchRows: [{ business_id: 'business', name: 'Fixture business', can_request: true }],
  searchFailed: false, searching: false, searchOpen: true,
  desktopSearchRef: { current: null }, desktopSearchInputRef: { current: null }, searchResultsRef: { current: null },
  handleSearchChange: () => {}, toggleSearch: () => {}, refreshSearch: () => {},
}) }));
beforeEach(() => vi.clearAllMocks());
it.each([
  ['partner_request_recently_declined', 'request_recently_declined'],
  ['partner_request_user_rate_limited', 'request_user_rate_limited'],
  ['partner_request_business_rate_limited', 'request_business_rate_limited'],
  ['partner_request_queue_full', 'request_queue_full'],
])('explains the server rejection %s with the central Feedback', async (code, key) => {
  mocks.rpc.mockImplementation(async name => name === 'get_partner_business_center'
    ? { data: [], error: null }
    : { data: null, error: { code: 'RATE_LIMIT_EXCEEDED', message: code } });
  render(<MemoryRouter><SelectPartnerBusiness user={{ id: 'partner', user_metadata: { name: 'Partner' } }} /></MemoryRouter>);
  const buttons = await screen.findAllByRole('button', { name: /solicitar/i });
  fireEvent.click(buttons[0]);
  await waitFor(() => expect(mocks.showMessage).toHaveBeenCalledWith(`partnerBusinessCenter.${key}`));
  expect(ptBR.partnerBusinessCenter[key]).toMatchObject({ variant: 'warning', screen: 'dark' });
  expect(mocks.rpc).toHaveBeenCalledWith('request_partner_access', { p_business_id: 'business', p_name: 'Partner' });
});

it.each([['pending_approval', 'request_pending_approval'], ['ok', 'request_active']])('uses the successful partner request notice for %s', async (status, key) => {
  mocks.rpc.mockImplementation(async name => name === 'get_partner_business_center'
    ? { data: [], error: null }
    : { data: { status }, error: null });
  render(<MemoryRouter><SelectPartnerBusiness user={{ id: 'partner', user_metadata: { name: 'Partner' } }} /></MemoryRouter>);
  fireEvent.click((await screen.findAllByRole('button', { name: /solicitar/i }))[0]);
  await waitFor(() => expect(mocks.showMessage).toHaveBeenCalledExactlyOnceWith(`partnerBusinessCenter.${key}`));
  expect(ptBR.partnerBusinessCenter[key]).toMatchObject({ variant: 'success', screen: 'light' });
  expect(mocks.rpc).toHaveBeenCalledWith('request_partner_access', { p_business_id: 'business', p_name: 'Partner' });
});
