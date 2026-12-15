import { supabase } from '../../shared/api/supabase';
import { withAuthRetry } from '../../shared/lib/auth/authSession';

export async function fetchCurrentClientId() {
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_current_client_id'),
    6000,
    'current-client-id'
  );

  if (error) throw error;
  return data || null;
}
