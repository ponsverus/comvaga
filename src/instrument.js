import * as Sentry from '@sentry/react';

const dsn = import.meta.env.VITE_SENTRY_DSN;
const EXTENSION_SCHEME_RE = /^(chrome|moz|safari-web|ms-browser|edge)-extension:\/\//i;

function isBrowserExtensionError(event) {
  const frames = event.exception?.values?.flatMap((value) => value.stacktrace?.frames || []) || [];
  return frames.length > 0 && frames.every((frame) =>
    EXTENSION_SCHEME_RE.test(frame.abs_path || frame.filename || '')
  );
}

if (dsn && import.meta.env.PROD) {
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    sendDefaultPii: false,
    integrations: [
      Sentry.browserTracingIntegration(),
    ],
    tracesSampleRate: 0.1,
    beforeSend(event) {
      return isBrowserExtensionError(event) ? null : event;
    },
  });
}
