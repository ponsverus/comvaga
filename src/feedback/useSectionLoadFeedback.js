import { useEffect, useRef } from 'react';
import { useFeedback } from './useFeedback';
import { ptBR } from './messages/ptBR';

export function useSectionLoadFeedback(section, messages) {
  const { showCustom } = useFeedback();
  const announced = useRef(null);

  useEffect(() => {
    if (section?.status !== 'failed' || !messages) {
      announced.current = null;
      return;
    }
    if (announced.current === section || !section.isCurrent()) return;
    announced.current = section;
    const { title, body, successTitle } = messages;
    showCustom({
      title, body, variant: 'warning',
      sequence: section.sequence,
      retry: {
        run: section.retry,
        isCurrent: section.isCurrent,
        failure: () => ({ body: ptBR.alerts.section_refresh_failed.body }),
        success: successTitle ? { ...ptBR.alerts.section_refresh_succeeded, title: successTitle } : undefined,
      },
    });
  }, [messages, section, showCustom]);
}
