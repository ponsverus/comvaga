import { act, fireEvent, renderHook, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { getFeedbackState } from '../../src/feedback/feedbackStore';
import { useClientActivity } from '../../src/pages/clientArea/useClientActivity';
import { useShowcaseInteractions } from '../../src/pages/showcase/hooks/useShowcaseInteractions';
import { supabase } from '../../src/supabase';
import { invokeProtectedAction } from '../../src/utils/protectedAction';

vi.mock('../../src/supabase', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('../../src/utils/protectedAction', () => ({ invokeProtectedAction: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  supabase.rpc.mockResolvedValue({ data: 'client-id', error: null });
  invokeProtectedAction.mockResolvedValue({ data: { id: 'review-id' }, error: null });
});

const comment = 'Gostei do atendimento.';
const rating = 5;

const flows = [
  {
    name: 'negócio na vitrine',
    action: 'create_business_review',
    target: { p_business_id: 'business-id' },
    render() {
      const props = {
        user: { id: 'user-id' }, userType: 'client', businessId: 'business-id',
        reviewRating: rating, reviewText: comment, refreshReviews: vi.fn(),
      };
      const hook = renderHook(() => useShowcaseInteractions(props), { wrapper: FeedbackProvider });
      return { submit: () => hook.result.current.submitReview(), unmount: hook.unmount };
    },
  },
  {
    name: 'profissional na área do cliente',
    action: 'create_professional_review',
    target: { p_booking_id: 'booking-id' },
    render() {
      const props = { clientId: 'client-id', feedback: { showMessage: vi.fn() } };
      const hook = renderHook(() => useClientActivity(props), { wrapper: FeedbackProvider });
      act(() => hook.result.current.openReview({ id: 'booking-id' }));
      act(() => {
        hook.result.current.setReviewRating(rating);
        hook.result.current.setReviewText(comment);
      });
      return { submit: () => hook.result.current.submitAppointmentReview(), unmount: hook.unmount };
    },
  },
];

it.each(flows)('pede autorização em cada tentativa e publica uma única vez no fluxo de $name', async (flow) => {
  const { submit } = flow.render();

  const open = () => {
    act(() => { void submit(); });
    return screen.getByRole('dialog', { name: 'Publicar depoimento?' });
  };
  const first = open();
  expect(first.firstElementChild).toHaveClass('backdrop-blur-sm');
  expect(within(first).getByText(/serão exibidos publicamente na vitrine/)).toBeVisible();
  expect(invokeProtectedAction).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(within(first).getByRole('button', { name: 'CANCELAR' })));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(invokeProtectedAction).not.toHaveBeenCalled();

  const second = open();
  act(() => { void submit(); });
  await act(async () => fireEvent.click(within(second).getByRole('button', { name: 'AUTORIZAR E PUBLICAR' })));
  expect(invokeProtectedAction).toHaveBeenCalledExactlyOnceWith(flow.action, {
    ...flow.target,
    p_rating: rating,
    p_comment: comment,
    p_consent: true,
  });
});

it.each(flows)('retira a confirmação ao sair da tela de $name', async (flow) => {
  const { submit, unmount } = flow.render();
  act(() => { void submit(); });
  expect(screen.getByRole('dialog', { name: 'Publicar depoimento?' })).toBeVisible();
  await act(async () => unmount());
  expect(getFeedbackState().open).toBe(false);
  expect(invokeProtectedAction).not.toHaveBeenCalled();
});
