export default function FeedbackPaginationActions({
  hasPrevious = false,
  hasNext = false,
  onPrevious,
  onNext,
  onFinish,
  finishText = 'OK',
  finishDisabled = false,
  previousDisabled = false,
  primaryButtonRef,
  containerClassName = 'flex gap-3',
  previousButtonClassName = '',
  primaryButtonClassName = '',
}) {
  return (
    <div className={containerClassName}>
      {hasPrevious ? (
        <button
          type="button"
          onClick={onPrevious}
          disabled={previousDisabled}
          className={previousButtonClassName}
        >
          ANTERIOR
        </button>
      ) : null}
      <button
        ref={primaryButtonRef}
        type="button"
        onClick={hasNext ? onNext : onFinish}
        disabled={!hasNext && finishDisabled}
        className={primaryButtonClassName}
      >
        {hasNext ? 'PRÓXIMA' : finishText}
      </button>
    </div>
  );
}
