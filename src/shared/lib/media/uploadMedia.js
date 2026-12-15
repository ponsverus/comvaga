import { supabase } from '../../api/supabase';
import { withAuthRetry } from '../auth/authSession';

export async function uploadMedia(kind, file, businessId) {
  const params = new URLSearchParams({ kind });
  if (businessId) params.set('businessId', businessId);
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke(`upload-media?${params}`, { body: file }),
    20000,
    `${kind}-upload`,
  );
  if (error) {
    const response = error.context;
    if (response instanceof Response) {
      const payload = await response.clone().json().catch(() => null);
      if (payload?.error) error.code = payload.error;
      if (Number.isInteger(payload?.daily_limit) && payload.daily_limit > 0) {
        error.dailyLimit = payload.daily_limit;
      }
    }
    throw error;
  }
  if (typeof data?.path !== 'string' || !data.path) throw new Error('media_upload_path_missing');
  return data.path;
}
