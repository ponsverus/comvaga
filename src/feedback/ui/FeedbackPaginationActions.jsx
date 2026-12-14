import { ptBR } from '../messages/ptBR';

export default function FeedbackPaginationActions({
  hasPrevious = false,
  hasNext = false,
  onPrevious,
  onNext,
  onFinish,
  onRetry,
  onClose,
  retrying = false,
  primaryButtonRef,
  previousButtonClassName = '',
  primaryButtonClassName = '',
  closeButtonClassName = '',
}) {
  const { retry, retrying: retryingText, close, previous, next, ok } = ptBR.alerts.actions;
  const retryButtonText = retrying ? retryingText : retry;
  const finishText = onRetry ? retryButtonText : ok;

  return (
    <>
      <div className="flex gap-3">
        {hasPrevious ? (
          <button
            type="button"
            onClick={onPrevious}
            disabled={retrying}
            className={`uppercase ${previousButtonClassName}`}
          >
            {previous}
          </button>
        ) : null}
        <button
          ref={primaryButtonRef}
          type="button"
          onClick={hasNext ? onNext : onRetry || onFinish}
          disabled={!hasNext && retrying}
          className={`uppercase ${primaryButtonClassName}`}
        >
          {hasNext ? next : finishText}
        </button>
      </div>
      {onRetry && (
        <button type="button" onClick={onClose} className={`uppercase ${closeButtonClassName}`}>
          {close}
        </button>
      )}
    </>
  );
}
