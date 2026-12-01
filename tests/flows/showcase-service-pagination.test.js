import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchShowcaseServicesFirstPages,
  fetchShowcaseServicesPage,
} from '../../src/pages/showcase/api/showcaseApi';
import { supabase } from '../../src/supabase';
import { SERVICES_PAGE_SIZE } from '../../src/utils/services';

vi.mock('../../src/supabase', () => ({ supabase: { rpc: vi.fn() } }));

describe('Showcase service pagination', () => {
  beforeEach(() => {
    supabase.rpc.mockReset();
    supabase.rpc.mockResolvedValue({ data: [], error: null });
  });

  it('uses the carousel page size for the initial pages', async () => {
    await fetchShowcaseServicesFirstPages('business-1', ['professional-1']);

    expect(supabase.rpc).toHaveBeenCalledWith('get_showcase_services_initial_pages', {
      p_business_id: 'business-1',
      p_professional_ids: ['professional-1'],
      p_limit: SERVICES_PAGE_SIZE,
    });
  });

  it('uses the carousel page size when loading a page by cursor', async () => {
    await fetchShowcaseServicesPage('professional-1', {
      cursor: { effective_price: 50, name: 'Service', id: 'service-1' },
    });

    expect(supabase.rpc).toHaveBeenCalledWith('get_showcase_services_page', {
      p_professional_id: 'professional-1',
      p_limit: SERVICES_PAGE_SIZE,
      p_cursor_effective_price: 50,
      p_cursor_name: 'Service',
      p_cursor_id: 'service-1',
    });
  });
});
