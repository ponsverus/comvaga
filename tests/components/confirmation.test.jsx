import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import BookingConfirmedModal from '../../src/pages/showcase/components/BookingConfirmedModal.jsx';

const defaultProps = {
  booking: { lastSlot: { label: '09:00', dateISO: '2026-11-16' } },
  styles: { bg: '', title: '', time: '', data: '', box: '', sub: '', hint: '', actionBtn: '', secondaryBtn: '' },
  calendarActionConfig: { primaryLabel: 'Baixar evento', primaryAction: vi.fn(), secondaryLabel: '', secondaryAction: null },
  formatDateBR: () => '16.11.2026',
  onClose: vi.fn(),
  navigate: vi.fn(),
};

describe('BookingConfirmedModal', () => {
  it('permanece oculto quando fechado', () => {
    render(<BookingConfirmedModal {...defaultProps} open={false} />);
    expect(screen.queryByText(/AGENDADO/i)).not.toBeInTheDocument();
  });
  it('apresenta data e hora confirmadas', () => {
    render(<BookingConfirmedModal {...defaultProps} open />);
    expect(screen.getByText('Agendado :)')).toBeInTheDocument();
    expect(screen.getByText('09:00')).toBeInTheDocument();
    expect(screen.getByText(/16\.11\.2026/)).toBeInTheDocument();
  });
  it('closes with Escape through the shared dialog', () => {
    const onClose = vi.fn();
    render(<BookingConfirmedModal {...defaultProps} open onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Agendado :)' });
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('executa o download do evento quando solicitado', () => {
    const primaryAction = vi.fn();
    render(<BookingConfirmedModal {...defaultProps} calendarActionConfig={{ ...defaultProps.calendarActionConfig, primaryAction }} open />);
    const download = screen.getByRole('button', { name: 'Baixar evento' });
    expect(download).toHaveClass('uppercase');
    fireEvent.click(download);
    expect(primaryAction).toHaveBeenCalledOnce();
  });
  it('fecha e retorna ao painel do cliente', () => {
    const onClose = vi.fn(); const navigate = vi.fn();
    render(<BookingConfirmedModal {...defaultProps} open onClose={onClose} navigate={navigate} />);
    fireEvent.click(screen.getByRole('button', { name: /prefiro esquecer/i }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/minha-area');
  });
  it('agendamento assistido volta ao dashboard sem mostrar download do evento', () => {
    const onClose = vi.fn(); const navigate = vi.fn();
    render(<BookingConfirmedModal {...defaultProps} open assistedBooking businessId="n1" onClose={onClose} navigate={navigate} />);
    expect(screen.queryByRole('button', { name: 'Baixar evento' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /voltar ao dashboard/i }));
    expect(navigate).toHaveBeenCalledWith('/dashboard', { state: { businessId: 'n1', activeTab: 'clients' } });
  });
});
