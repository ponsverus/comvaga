export default function FeedbackPaginationActions({
  hasPrevious = false,
  hasNext = false,
  onPrevious,
  onNext,
  onFinish,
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
          className={`uppercase ${previousButtonClassName}`}
        >
          Anterior
        </button>
      ) : null}
      <button
        ref={primaryButtonRef}
        type="button"
        onClick={hasNext ? onNext : onFinish}
        className={`uppercase ${primaryButtonClassName}`}
      >
        {hasNext ? 'Próxima' : 'OK'}
      </button>
    </div>
  );
}
