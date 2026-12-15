import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../shared/api/supabase';
import { withPublicAuthRetry } from '../../shared/lib/auth/authSession';
import { businessGroupContext, pendingBusinessGroup, resolveBusinessGroup } from './businessGroupResolution.js';

export function useBusinessGroup(businessType, publicGroup = null, businessId = null) {
  const context = useMemo(() => businessGroupContext(businessType, publicGroup, businessId),
    [businessType, publicGroup, businessId]);
  const [resolution, setResolution] = useState(() => pendingBusinessGroup(context));
  const [attempt, setAttempt] = useState(0);
  const [previousContext, setPreviousContext] = useState(context);
  if (previousContext !== context) {
    setPreviousContext(context);
    setResolution((previous) => pendingBusinessGroup(context, previous));
  }
  const retry = useCallback(() => {
    setResolution((previous) => pendingBusinessGroup(context, previous));
    setAttempt((value) => value + 1);
  }, [context]);

  useEffect(() => {
    let active = true;
    resolveBusinessGroup(context, async (type) => {
      const { data, error } = await withPublicAuthRetry(
        () => supabase.rpc('business_type_group', { p_type: type }),
        6000,
        'business-type-group'
      );
      if (error) throw error;
      return data;
    })
      .then((value) => {
        if (active) setResolution(value);
      })
      .catch((error) => {
        if (!active) return;
        console.warn('Falha ao resolver business_type_group.', error);
        setResolution((previous) => ({ ...pendingBusinessGroup(context, previous), status: 'error', error }));
      });

    return () => { active = false; };
  }, [context, attempt]);

  const current = context.group
    ? { key: context.key, group: context.group, status: 'ready', error: null }
    : resolution.key === context.key ? resolution : pendingBusinessGroup(context);
  return { ...current, retry };
}
