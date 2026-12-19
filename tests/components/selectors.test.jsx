import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ProfessionalSelect from '../../src/pages/dashboard/components/ProfessionalSelect.jsx';
import DatePicker from '../../src/pages/dashboard/components/DatePicker.jsx';

const professionals = [
  { id: 'p1', name: 'Ana', status: 'active', occupation: 'Barbeiro' },
  { id: 'p2', name: 'Bruno', status: 'inactive' },
];

describe('ProfessionalSelect', () => {
  it('exibe placeholder sem profissional selecionado', () => {
    render(<ProfessionalSelect value={null} onChange={() => {}} professionals={professionals} />);
    expect(screen.getByRole('button', { name: /selecione/i })).toBeInTheDocument();
  });
  it('oculta profissionais inativos automaticamente', async () => {
    render(<ProfessionalSelect value={null} onChange={() => {}} professionals={professionals} />);
    fireEvent.click(screen.getByRole('button', { name: /selecione/i }));
    expect(await screen.findByRole('button', { name: /ana/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /bruno/i })).not.toBeInTheDocument();
  });
  it('seleciona profissional e fecha lista', async () => {
    const onChange = vi.fn();
    render(<ProfessionalSelect value={null} onChange={onChange} professionals={professionals} />);
    fireEvent.click(screen.getByRole('button', { name: /selecione/i }));
    fireEvent.click(await screen.findByRole('button', { name: /ana/i }));
    expect(onChange).toHaveBeenCalledWith('p1');
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
  it('pode mostrar profissionais inativos se configurado', async () => {
    render(<ProfessionalSelect value={null} onChange={() => {}} activeOnly={false} professionals={professionals} />);
    fireEvent.click(screen.getByRole('button', { name: /selecione/i }));
    expect(await screen.findByRole('button', { name: /bruno/i })).toBeInTheDocument();
  });
});

describe('DatePicker', () => {
  it('mostra o valor selecionado em formato brasileiro', () => {
    render(<DatePicker value="2026-11-16" todayISO="2026-11-14" onChange={() => {}} />);
    expect(screen.getByRole('button', { name: '16.11.2026' })).toBeInTheDocument();
  });
  it('seleciona dia e retorna ISO', async () => {
    const onChange = vi.fn();
    render(<DatePicker value="" todayISO="2026-11-14" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /selecionar/i }));
    await screen.findByRole('dialog');
    expect(screen.getByText('nov 2026')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '20' }));
    expect(onChange).toHaveBeenCalledWith('2026-11-20');
  });
  it('atalho hoje retorna a data informada', async () => {
    const onChange = vi.fn();
    render(<DatePicker value="" todayISO="2026-11-14" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /selecionar/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^hoje$/i }));
    expect(onChange).toHaveBeenCalledWith('2026-11-14');
  });
});
