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
  const { retry, retrying: retryingText, close } = ptBR.alerts.refresh_actions;
  const retryButtonText = retrying ? retryingText : retry;
  const finishText = onRetry ? retryButtonText : 'OK';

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
            Anterior
          </button>
        ) : null}
        <button
          ref={primaryButtonRef}
          type="button"
          onClick={hasNext ? onNext : onRetry || onFinish}
          disabled={!hasNext && retrying}
          className={`uppercase ${primaryButtonClassName}`}
        >
          {hasNext ? 'Próxima' : finishText}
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
