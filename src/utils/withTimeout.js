function createTimeoutError(ms, label) {
  const error = new Error(`Timeout (${label}) em ${ms}ms`);
  error.code = 'REQUEST_TIMEOUT';
  return error;
}

function isAbortError(error) {
  const name = String(error?.name || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  return name === 'aborterror'
    || message.includes('aborted')
    || message.includes('signal is aborted');
}

export function withTimeout(request, ms, label = 'timeout', signal) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const controller = typeof AbortController !== 'undefined' && typeof request?.abortSignal === 'function'
    ? new AbortController()
    : null;

  let didTimeout = false;
  let timeoutError = null;
  let timeoutId;

  const promise = Promise.resolve(controller ? request.abortSignal(controller.signal) : request)
    .catch((error) => {
      if (didTimeout && isAbortError(error)) throw timeoutError;
      throw error;
    });

  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      didTimeout = true;
      timeoutError = createTimeoutError(ms, label);
      if (controller) controller.abort(timeoutError);
      reject(timeoutError);
    }, ms);
  });

  const requests = [promise, timeout];
  let abort;
  if (signal) {
    requests.push(new Promise((_, reject) => {
      abort = () => {
        controller?.abort(signal.reason);
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
    }));
  }

  return Promise.race(requests).finally(() => {
    clearTimeout(timeoutId);
    if (abort) signal.removeEventListener('abort', abort);
  });
}
