import { useEffect, useRef } from 'react';
import { useFeedback } from './useFeedback';

export function useSectionLoadFeedback(section, messages, { retryable = true, failure } = {}) {
  const { showSectionFailure, showCustom } = useFeedback();
  const announced = useRef(null);

  useEffect(() => {
    if (section?.status !== 'failed' || !messages) {
      announced.current = null;
      return;
    }
    if (announced.current === section || !section.isCurrent()) return;
    announced.current = section;
    if (!retryable) {
      showCustom({ ...messages, variant: 'warning', sequence: section.sequence });
      return;
    }
    showSectionFailure({ ...messages, variant: 'warning' }, {
      sequence: section.sequence,
      retry: {
        run: section.retry,
        isCurrent: section.isCurrent,
        ...(failure ? { failure: () => failure(section.getError?.() ?? section.error) } : {}),
      },
    });
  }, [messages, section, retryable, failure, showCustom, showSectionFailure]);
}
