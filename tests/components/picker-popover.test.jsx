import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DatePicker from '../../src/pages/dashboard/components/DatePicker';
import MonthSelect from '../../src/pages/dashboard/components/MonthSelect';

it.each([
  ['day', DatePicker, '2026-12-20', '20.12.2026'],
  ['month', MonthSelect, '2026-11', 'Novembro'],
])('opens the %s picker outside clipping ancestors and closes with Escape', async (_kind, Picker, value, label) => {
  const { container } = render(<div style={{ overflow: 'hidden' }}><Picker value={value} todayISO="2026-12-20" onChange={vi.fn()} /></div>);
  const trigger = screen.getByRole('button', { name: label });
  trigger.focus();
  fireEvent.click(trigger);
  const popup = await screen.findByRole('dialog', { name: label });
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  expect(container.contains(popup)).toBe(false);
  expect(trigger).toHaveAttribute('aria-controls', popup.id);
  fireEvent.keyDown(popup, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(trigger).toHaveFocus();
});

it.each([
  ['day', DatePicker, '2026-12-20'],
  ['month', MonthSelect, '2026-11'],
])('dismisses the %s picker with an outside pointer press', async (_kind, Picker, value) => {
  render(<><Picker value={value} todayISO="2026-12-20" onChange={vi.fn()} /><button>Outside</button></>);
  fireEvent.click(screen.getAllByRole('button')[0]);
  await screen.findByRole('dialog');
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('preserves month selection and the restriction on future years', async () => {
  const change = vi.fn();
  render(<MonthSelect value="2026-11" todayISO="2026-12-20" onChange={change} />);
  fireEvent.click(screen.getByRole('button', { name: 'Novembro' }));
  const popup = await screen.findByRole('dialog');
  expect(within(popup).getByRole('button', { name: 'Próximo ano' })).toBeDisabled();
  fireEvent.click(within(popup).getByRole('button', { name: 'Ano anterior' }));
  fireEvent.click(within(popup).getByRole('button', { name: 'Jan' }));
  expect(change).toHaveBeenCalledWith('2025-01');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
