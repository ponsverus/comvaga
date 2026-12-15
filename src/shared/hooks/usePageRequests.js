import { useCallback, useRef } from 'react';

export function usePageRequests() {
  const requests = useRef(new Map());

  const runPageRequest = useCallback(async ({ key, isActive, setLoadingMore, run }) => {
    if (!isActive() || requests.current.has(key)) return null;
    const controller = new AbortController();
    const request = { controller, isActive, setLoadingMore };
    const isCurrent = () => requests.current.get(key) === request && isActive();
    requests.current.set(key, request);

    try {
      setLoadingMore(true);
      return await run(controller.signal, isCurrent);
    } catch (error) {
      if (!isCurrent()) return null;
      throw error;
    } finally {
      if (requests.current.get(key) === request) {
        requests.current.delete(key);
        if (isActive()) setLoadingMore(false);
      }
    }
  }, []);

  const abortPage = useCallback((key) => {
    const request = requests.current.get(key);
    if (!request) return;
    requests.current.delete(key);
    request.controller.abort();
    if (request.isActive()) request.setLoadingMore(false);
  }, []);

  // The caller is replacing or unmounting the affected lists, so it owns the loading state.
  const abortPages = useCallback((matches = () => true) => {
    for (const [key, request] of requests.current) {
      if (!matches(key)) continue;
      requests.current.delete(key);
      request.controller.abort();
    }
  }, []);

  return { runPageRequest, abortPage, abortPages };
}
