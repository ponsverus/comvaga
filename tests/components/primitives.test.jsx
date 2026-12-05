import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import SearchEmptyState from '../../src/components/SearchEmptyState.jsx';
import BusinessGroupNotice from '../../src/components/BusinessGroupNotice.jsx';
import Heart from '../../src/pages/clientArea/components/Heart.jsx';
import ReviewStar from '../../src/pages/clientArea/components/ReviewStar.jsx';

describe('SearchEmptyState', () => {
  it('anuncia busca sem resultados', () => {
    render(<SearchEmptyState />);
    expect(screen.getByRole('status', { name: 'Nenhum resultado encontrado' })).toBeInTheDocument();
  });
  it('aceita classe adicional sem perder classe original', () => {
    render(<SearchEmptyState className="minha-classe" />);
    expect(screen.getByRole('status')).toHaveClass('minha-classe');
  });
});

describe('BusinessGroupNotice', () => {
  it('mostra carregamento e impede nova tentativa durante o processo', () => {
    render(<BusinessGroupNotice status="loading" onRetry={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('Carregando dados');
    expect(screen.queryByRole('button', { name: /tentar novamente/i })).not.toBeInTheDocument();
  });
  it('permite nova tentativa pelo alerta de tela cheia', () => {
    const onRetry = vi.fn();
    render(<BusinessGroupNotice status="error" onRetry={onRetry} />);
    const dialog = screen.getByRole('dialog', { name: 'Erro ao carregar' });
    expect(within(dialog).getByText('Falha ao carregar estes dados.')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: /tentar novamente/i }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('mantem o comando de tentar novamente apos fechar e reabre o alerta se a falha voltar', () => {
    const onRetry = vi.fn();
    const { rerender } = render(<BusinessGroupNotice status="error" onRetry={onRetry} />);
    const dialog = screen.getByRole('dialog', { name: 'Erro ao carregar' });
    fireEvent.click(within(dialog).getByRole('button', { name: /fechar/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('Falha ao carregar estes dados.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    expect(onRetry).toHaveBeenCalledOnce();

    rerender(<BusinessGroupNotice status="loading" onRetry={onRetry} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    rerender(<BusinessGroupNotice status="error" onRetry={onRetry} />);
    expect(screen.getByRole('dialog', { name: 'Erro ao carregar' })).toBeVisible();
  });
});

describe('Heart e ReviewStar', () => {
  it('icone preenchido usa cor atual', () => {
    const { container } = render(<Heart filled size={24} />);
    expect(container.querySelector('svg')).toHaveAttribute('fill', 'currentColor');
  });
  it('icone vazio fica sem preenchimento', () => {
    const { container } = render(<Heart />);
    expect(container.querySelector('svg')).toHaveAttribute('fill', 'none');
  });
  it('estrela possui nome acessivel e aciona callback ao clicar', () => {
    const onClick = vi.fn();
    render(<ReviewStar active label="Nota 4" onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Nota 4' }));
    expect(onClick).toHaveBeenCalledOnce();
  });
  it('estrela ativa indica classe de destaque', () => {
    render(<ReviewStar active label="Nota 5" onClick={() => {}} />);
    expect(screen.getByRole('button', { name: 'Nota 5' }).firstChild).toHaveClass('text-primary');
  });
});
