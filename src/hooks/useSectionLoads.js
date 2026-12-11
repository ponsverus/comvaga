import { useCallback, useRef, useState } from 'react';

export function useSectionLoads() {
  const [sections, setSections] = useState({});
  const requests = useRef(new Map());

  const resetSections = useCallback(() => {
    requests.current.clear();
    setSections({});
  }, []);

  const loadSection = useCallback((key, { load, apply, isActive, handleError }) => {
    const request = { sequence: Symbol(key) };
    const isCurrent = () => isActive() && requests.current.get(key) === request;
    const retry = async () => {
      if (!isCurrent() || request.succeeded) return null;
      try {
        const data = await load();
        if (!isCurrent()) return null;
        apply(data);
        request.succeeded = true;
        setSections((current) => ({ ...current, [key]: { status: 'ready' } }));
        return true;
      } catch (error) {
        if (!isCurrent()) return null;
        if (handleError?.(error)) return null;
        console.warn('Falha ao carregar seção:', key, error);
        return false;
      }
    };

    requests.current.set(key, request);
    setSections((current) => ({ ...current, [key]: { status: 'loading' } }));
    void retry().then((result) => {
      if (result === false && isCurrent()) {
        setSections((current) => ({ ...current, [key]: { status: 'failed', sequence: request.sequence, retry, isCurrent } }));
      }
    });
  }, []);

  return { sections, loadSection, resetSections };
}
