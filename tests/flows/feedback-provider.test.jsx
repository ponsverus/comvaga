import { useEffect, useLayoutEffect } from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { dismissFeedback, enqueueFeedback, getFeedbackState } from '../../src/feedback/feedbackStore';

afterEach(() => {
  act(() => {
    while (getFeedbackState().open) dismissFeedback();
  });
});

it.each([useLayoutEffect, useEffect])('shows an alert emitted during child mounting (%s)', (useMountEffect) => {
  function InitialAlert() {
    useMountEffect(() => {
      enqueueFeedback({ type: 'message', title: 'Aviso inicial', body: 'Teste', buttonText: 'OK' });
    }, []);
    return null;
  }

  render(<FeedbackProvider><InitialAlert /></FeedbackProvider>);
  expect(getFeedbackState().open).toBe(true);
  expect(screen.getByText('Aviso inicial')).toBeInTheDocument();
  expect(getFeedbackState().hasNext).toBe(false);
});
