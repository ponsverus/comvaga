import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ServiceModal from '../../src/pages/dashboard/components/ServiceModal';
import ProfessionalModal from '../../src/pages/dashboard/components/ProfessionalModal';

const professionals = [{ id: 'p1', name: 'Ana', status: 'active' }];

function Form({ kind, saving = false }) {
  const [show, setShow] = useState(false);
  const common = { show, onClose: () => setShow(false), onSubmit: vi.fn() };
  return <>
    <button onClick={() => setShow(true)}>Open form</button>
    {kind === 'service'
      ? <ServiceModal {...common} formService={{ name: '', professional_id: '', price: '', duration_minutes: '', offer_price: '' }} setFormService={vi.fn()} professionals={professionals} modalNewLabel="Novo serv" submittingService={saving} />
      : <ProfessionalModal {...common} formProfessional={{ occupation: '', years_experience: '' }} setFormProfessional={vi.fn()} weekdays={[{ value: 1, label: 'Seg' }]} submittingProfessional={saving} />}
  </>;
}

it.each(['service', 'professional'])('uses an accessible modal and returns focus when the %s form closes', (kind) => {
  render(<Form kind={kind} />);
  const trigger = screen.getByRole('button', { name: 'Open form' });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: kind === 'service' ? 'Novo serv' : 'Editar profissional' });
  expect(dialog).toHaveAttribute('open');
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger).toHaveFocus();
});

it.each(['service', 'professional'])('keeps the %s form open during saving', (kind) => {
  render(<Form kind={kind} saving />);
  fireEvent.click(screen.getByRole('button', { name: 'Open form' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('button', { name: 'Fechar' })).toBeDisabled();
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(dialog).toHaveAttribute('open');
});

it('does not expose a name field in the professional edit form', () => {
  render(<Form kind="professional" />);
  fireEvent.click(screen.getByRole('button', { name: 'Open form' }));
  const dialog = screen.getByRole('dialog', { name: 'Editar profissional' });

  expect(within(dialog).queryByText('Nome', { exact: true })).toBeNull();
  expect(within(dialog).getAllByRole('textbox')).toHaveLength(1);
  expect(within(dialog).getByPlaceholderText('Ex: barbeiro, manicure...')).toBeInTheDocument();
  expect(within(dialog).getByPlaceholderText('Anos de experiência')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Salvar' })).toBeEnabled();
});

it('keeps the professional popover inside its modal and selects an item', async () => {
  render(<Form kind="service" />);
  fireEvent.click(screen.getByRole('button', { name: 'Open form' }));
  const dialog = screen.getByRole('dialog', { name: 'Novo serv' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Selecione' }));
  const popup = await screen.findByRole('dialog', { name: 'Selecione' });
  expect(dialog).toContainElement(popup);
  fireEvent.click(within(popup).getByRole('button', { name: /Ana/ }));
  expect(screen.queryByRole('dialog', { name: 'Selecione' })).toBeNull();
  expect(dialog).toHaveAttribute('open');
});

it('dismisses the popover with Escape without canceling the service form', async () => {
  render(<Form kind="service" />);
  fireEvent.click(screen.getByRole('button', { name: 'Open form' }));
  const dialog = screen.getByRole('dialog', { name: 'Novo serv' });
  const trigger = within(dialog).getByRole('button', { name: 'Selecione' });
  fireEvent.click(trigger);
  const popup = await screen.findByRole('dialog', { name: 'Selecione' });
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  fireEvent(popup, escape);
  expect(escape.defaultPrevented).toBe(true);
  expect(screen.queryByRole('dialog', { name: 'Selecione' })).toBeNull();
  expect(dialog).toHaveAttribute('open');
});

it('dismisses a nested TimePicker without canceling the professional form', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  render(<Form kind="professional" />);
  fireEvent.click(screen.getByRole('button', { name: 'Open form' }));
  const dialog = screen.getByRole('dialog', { name: 'Editar profissional' });
  const trigger = within(dialog).getAllByRole('button', { name: /\d{2}:\d{2}/ })[0];
  trigger.focus();
  fireEvent.click(trigger);
  const clock = screen.getByRole('dialog', { name: 'Horário' });
  fireEvent(clock, new Event('cancel', { bubbles: true, cancelable: true }));
  expect(screen.queryByRole('dialog', { name: 'Horário' })).toBeNull();
  expect(dialog).toHaveAttribute('open');
  expect(trigger).toHaveFocus();
});
