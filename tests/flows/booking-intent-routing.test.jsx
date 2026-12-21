import App from '../../src/App.jsx';
import { useAppSession } from '../../src/app/useAppSession';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { PostLoginRedirect } from '../../src/app/RouteSupport.jsx';
import { saveBookingIntent, getBookingIntent } from '../../src/features/booking/bookingIntent.js';

vi.mock('../../src/app/useAppSession', () => ({ useAppSession: vi.fn() }));
vi.mock('../../src/app/lazyPages', async (importOriginal) => ({
  ...await importOriginal(),
  Showcase: () => <Destination />,
  ClientArea: () => <Destination />,
}));
vi.mock('../../src/shared/api/supabase', () => ({ supabase: {} }));
const selection = { path: '/v/teste', businessId: 'b1', professionalId: 'p1', serviceId: 's1' };
function Destination() {
  const location = useLocation();
  return <div data-testid="destination">{location.pathname}:{String(location.state?.resumeBooking === true)}</div>;
}
function showRedirect(userType, fallback) {
  render(<MemoryRouter initialEntries={['/login']}>
    <Routes>
      <Route path="/login" element={<PostLoginRedirect userType={userType} fallback={fallback} />} />
      <Route path="*" element={<Destination />} />
    </Routes>
  </MemoryRouter>);
}
beforeEach(() => localStorage.clear());
it('redirects a client to the chosen Vitrine and leaves consumption to validation', async () => {
  saveBookingIntent(selection);
  showRedirect('client', '/minha-area');
  expect(await screen.findByTestId('destination')).toHaveTextContent('/v/teste:true');
  expect(getBookingIntent()).toMatchObject(selection);
});
it('uses the normal client destination without an intent', async () => {
  showRedirect('client', '/minha-area');
  expect(await screen.findByTestId('destination')).toHaveTextContent('/minha-area:false');
});
it.each(['/dashboard', '/selecionar-negocio-parceiro', '/cadastro/profissional/retomada'])('preserves professional destination %s', async (fallback) => {
  saveBookingIntent(selection);
  showRedirect('professional', fallback);
  expect(await screen.findByTestId('destination')).toHaveTextContent(`${fallback}:false`);
  expect(getBookingIntent()).toBeNull();
});

afterEach(() => { window.history.replaceState(null, '', '/'); vi.restoreAllMocks(); });
it.each(['/login', '/login/parceiro', '/cadastro', '/cadastro/cliente', '/cadastro/profissional', '/cadastro/parceiro'])('wires authenticated client continuation through App at %s', async (path) => {
  window.history.replaceState(null, '', path);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  useAppSession.mockReturnValue({ user: { id: 'client' }, userType: 'client', booting: false, setRecoveryMode: vi.fn() });
  saveBookingIntent(selection);
  render(<App />);
  expect(await screen.findByTestId('destination')).toHaveTextContent('/v/teste:true');
});
it('keeps password recovery ahead of the pending booking', async () => {
  window.history.replaceState(null, '', '/login');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  useAppSession.mockReturnValue({ user: { id: 'client' }, userType: 'client', booting: false, inRecovery: true, setRecoveryMode: vi.fn() });
  saveBookingIntent(selection);
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Definir nova senha' })).toBeVisible();
  expect(getBookingIntent()).not.toBeNull();
});
