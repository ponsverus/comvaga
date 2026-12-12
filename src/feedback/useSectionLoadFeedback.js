import { useEffect, useRef } from 'react';
import { useFeedback } from './useFeedback';
import { ptBR } from './messages/ptBR';

export function useSectionLoadFeedback(section, messages) {
  const { showSectionFailure } = useFeedback();
  const announced = useRef(null);

  useEffect(() => {
    if (section?.status !== 'failed' || !messages) {
      announced.current = null;
      return;
    }
    if (announced.current === section || !section.isCurrent()) return;
    announced.current = section;
    showSectionFailure({ ...messages, variant: 'warning' }, {
      sequence: section.sequence,
      retry: {
        run: section.retry,
        isCurrent: section.isCurrent,
        failure: () => ({ body: ptBR.alerts.section_refresh_failed.body }),
      },
    });
  }, [messages, section, showSectionFailure]);
}
