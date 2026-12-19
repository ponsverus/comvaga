import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DatePicker from '../../src/pages/dashboard/components/DatePicker';

it('disables dates after the inclusive maximum and allows the boundary date', async () => {
  const change = vi.fn();
  render(<DatePicker value="2027-06-18" onChange={change} todayISO="2026-12-20" minDateISO="2026-12-20" maxDateISO="2027-06-18" />);
  fireEvent.click(screen.getByRole('button', { name: '18.06.2027' }));
  expect(await screen.findByRole('button', { name: '18' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '19' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '19' }));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '18' }));
  expect(change).toHaveBeenCalledWith('2027-06-18');
});

it('preserves unrestricted date pickers used elsewhere in the dashboard', async () => {
  const change = vi.fn();
  render(<DatePicker value="2027-06-18" onChange={change} todayISO="2026-12-20" />);
  fireEvent.click(screen.getByRole('button', { name: '18.06.2027' }));
  expect(await screen.findByRole('button', { name: '19' })).toBeEnabled();
});
