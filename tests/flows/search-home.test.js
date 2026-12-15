
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchHome } from '../../src/features/businessSearch/searchBusinesses.js';
import { supabase } from '../../src/shared/api/supabase.js';

vi.mock('../../src/shared/api/supabase.js', () => ({ supabase: { rpc: vi.fn() } }));
beforeEach(() => vi.clearAllMocks());

describe('Pesquisa da Home com RPC simulada', () => {
  it('ignora pesquisas curtas', async () => {
    expect(await searchHome('ab')).toEqual([]);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
  it('normaliza a pesquisa e envia os dados esperados', async () => {
    supabase.rpc.mockResolvedValue({ data: [{ id: 'n1', slug: 'white' }], error: null });
    expect(await searchHome('  barbearia  ', { limit: 5 })).toEqual([{ id: 'n1', slug: 'white' }]);
    expect(supabase.rpc).toHaveBeenCalledWith('search_home', { p_term: 'barbearia', p_limit: 5 });
  });
  it('descarta resultados sem slug', async () => {
    supabase.rpc.mockResolvedValue({ data: [{ id: 'n1', slug: 'black' }, { id: 'n2' }], error: null });
    expect(await searchHome('barbearia')).toEqual([{ id: 'n1', slug: 'black' }]);
  });
  it('propaga falha da RPC simulada', async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: new Error('falha simulada') });
    await expect(searchHome('barbearia')).rejects.toThrow('falha simulada');
  });
});
