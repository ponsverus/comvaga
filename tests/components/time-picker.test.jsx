import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TimePicker from '../../src/pages/dashboard/components/TimePicker';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('PointerEvent', MouseEvent);
  const ctx = Object.fromEntries(['setTransform', 'clearRect', 'beginPath', 'arc', 'fill', 'fillText', 'moveTo', 'lineTo', 'stroke'].map((name) => [name, vi.fn()]));
  ctx.createRadialGradient = () => ({ addColorStop: vi.fn() });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 256, height: 256 });
});
afterEach(() => vi.useRealTimers());

function open(value = '08:30') {
  const onChange = vi.fn();
  const view = render(<TimePicker value={value} onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: new RegExp(value || '-') });
  trigger.focus();
  fireEvent.click(trigger);
  return { ...view, onChange, trigger, dialog: screen.getByRole('dialog', { name: 'Horário' }) };
}

it('offers the grid with the current value and confirms a zero-padded time', () => {
  const { onChange, dialog } = open('08:30');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Horários' }));
  expect(within(dialog).getByRole('button', { name: 'Horários' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(dialog).getByRole('button', { name: 'Relógio' })).toHaveAttribute('aria-pressed', 'false');
  const hours = within(dialog).getByRole('group', { name: 'Hora' });
  const minutes = within(dialog).getByRole('group', { name: 'Minutos' });
  expect(within(hours).getAllByRole('button')).toHaveLength(24);
  expect(within(minutes).getAllByRole('button')).toHaveLength(12);
  expect(within(hours).getByRole('button', { name: '08' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(minutes).getByRole('button', { name: '30' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(within(hours).getByRole('button', { name: '00' }));
  fireEvent.click(within(minutes).getByRole('button', { name: '05' }));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Definir' }));
  expect(onChange).toHaveBeenCalledWith('00:05');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('preserves clock selection of hours and five-minute increments', () => {
  const { dialog, onChange } = open();
  const canvas = dialog.querySelector('canvas');
  fireEvent.pointerDown(canvas, { clientX: 224, clientY: 128 });
  fireEvent.pointerUp(canvas, { clientX: 224, clientY: 128 });
  act(() => vi.advanceTimersByTime(340));
  fireEvent.pointerDown(canvas, { clientX: 224, clientY: 128 });
  fireEvent.pointerUp(canvas, { clientX: 224, clientY: 128 });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Definir' }));
  expect(onChange).toHaveBeenCalledWith('03:15');
});

it('cancels the delayed mode switch when changing views', () => {
  const { dialog, onChange } = open();
  fireEvent.pointerDown(dialog.querySelector('canvas'), { clientX: 224, clientY: 128 });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Horários' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Relógio' }));
  act(() => vi.advanceTimersByTime(400));
  fireEvent.pointerDown(dialog.querySelector('canvas'), { clientX: 128, clientY: 32 });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Definir' }));
  expect(onChange).toHaveBeenCalledWith('12:30');
});

it('cancels old transitions when closing and reopening without saving', () => {
  const { dialog, onChange, trigger } = open();
  fireEvent.pointerDown(dialog.querySelector('canvas'), { clientX: 224, clientY: 128 });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }));
  expect(onChange).not.toHaveBeenCalled();
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  act(() => vi.advanceTimersByTime(400));
  fireEvent.pointerDown(screen.getByRole('dialog').querySelector('canvas'), { clientX: 128, clientY: 32 });
  fireEvent.click(screen.getByRole('button', { name: 'Definir' }));
  expect(onChange).toHaveBeenCalledWith('12:30');
});

it('clears the value and closes the picker', () => {
  const { onChange } = open();
  fireEvent.click(screen.getByRole('button', { name: 'Limpar' }));
  expect(onChange).toHaveBeenCalledWith('');
  expect(screen.queryByRole('dialog')).toBeNull();
});
