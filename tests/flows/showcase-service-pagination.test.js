import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchShowcaseServiceById,
  fetchShowcaseServicesFirstPages,
  fetchShowcaseServicesPage,
} from '../../src/pages/showcase/api/showcaseApi';
import { supabase } from '../../src/shared/api/supabase';
import { SERVICES_PAGE_SIZE } from '../../src/entities/service/servicePages';

vi.mock('../../src/shared/api/supabase', () => ({ supabase: { rpc: vi.fn() } }));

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

it('loads a service for rebooking through the showcase RPC', async () => {
  const service = { id: 'service-1', price: 80, offer_price: 60 };
  const maybeSingle = vi.fn().mockResolvedValue({ data: service, error: null });
  supabase.rpc.mockReset().mockReturnValue({ maybeSingle });

  await expect(fetchShowcaseServiceById({
    serviceId: 'service-1',
    professionalId: 'professional-1',
  })).resolves.toEqual({ ...service, effective_price: 60 });
  expect(supabase.rpc).toHaveBeenCalledWith('get_showcase_service_by_id', {
    p_service_id: 'service-1',
    p_professional_id: 'professional-1',
  });
  expect(maybeSingle).toHaveBeenCalledOnce();
});
