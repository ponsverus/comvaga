# OneSignal email delivery

The three email Edges share `supabase/functions/_shared/onesignal-email.ts`. It performs exactly one provider request, requires a message ID and no provider errors, keeps the timeout active while reading the response, and returns safe typed failures. It never selects recipients, generates event identities, schedules retries or writes database logs.

## Preserved policies

| Flow | Provider deadline | Recipient policy | Recovery |
| --- | --- | --- | --- |
| Auth hook | 4 seconds | Existing transactional/unsubscribe and tracking settings | Same token identity, or signed webhook ID for tokenless events |
| Appointment notices | Up to 8 seconds per recipient within a 35-second dispatch budget | Existing unsubscribe and tracking defaults | Private frozen recipient deliveries, explicit claims and provider keys |
| Administrative central | 10 seconds | Existing support recipient and transactional settings | Existing occurrence queue, claim token and idempotency key |

The native Auth hook has a five-second total invocation budget, so its transport timeout is not replaced by the central's deadline. Auth requires provider acceptance evidence even for HTTP 200. Its token-based key derivation is unchanged for deployment compatibility; tokenless hook retries use the verified `webhook-id`, not a new random key.

## Appointment events and recipient deliveries

`public.notifications_logs` remains the logical event and dispatch summary. `private.notification_deliveries` stores a complete frozen payload per recipient, a stable OneSignal UUID, state and attempt ownership. Registration is atomic: a partner/owner event cannot be prepared with only one of two intended recipients because of a transient Auth lookup failure. Once prepared, retries reuse the same recipient list and content.

Only the current claim token can finalize a sending delivery. Accepted recipients are skipped on later attempts. Interrupted claims can be resumed after two minutes; error retries wait at least one minute and honor provider `Retry-After` when present. The existing fifteen-minute notification cron recovers interrupted deliveries and reconciles logs. It does not turn HTTP success into acceptance for events that have a recipient ledger.

A reminder retry reuses its parent log for the same appointment/date/start time. A new schedule has a different identity. Old reminders cannot set `reminder_sent` for a new schedule. Outdated reminders are marked `skipped`, not falsely marked sent. Separate status-change events retain separate identities.

OneSignal keeps notification idempotency keys for thirty days. This implementation refuses new sends after the logical event is twenty-nine days old; it does not create a new provider key to bypass that boundary. Provider acceptance is not proof of inbox delivery.

Recipient addresses and HTML stay in the private table. Browser roles cannot read them, and the service role uses restricted RPCs rather than direct table access. Deleting a notification log cascades to its private payloads, so the existing sixty-day log cleanup is also their retention boundary. Authentication tokens are never stored in this table.

## Rollout

1. Apply `20261227152347_idempotent_appointment_email_deliveries.sql` (schema/RPC expansion and ledger-aware reconciliation). Legacy notifications remain supported.
2. Publish `auth-email`, `monitor-protections` and `notifications`, all with the identical shared transport file. Preserve their existing JWT flags and entry authentication.
3. Apply `20261227152820_activate_idempotent_notification_dispatch.sql` to enable stable reminder dispatch and the asynchronous forty-five-second database-to-Edge budget.

Check for in-flight legacy notification requests before switching the sender. Do not test by creating artificial production email events. The new ledger cannot retrospectively identify provider requests sent by the old implementation without idempotency keys.

## Validation

Unit tests execute the real transport and Edge handlers using mocked provider/database calls. They cover response-body timeouts, missing provider IDs, stable Auth keys, partial appointment success, uncertain responses, unchanged message payloads, and existing central delivery behavior.

`tests/postgres/notification-deliveries.mjs` requires a disposable database named `comvaga_notifications_test` (or that prefix plus a test suffix) in `TEST_DATABASE_URL`. It builds a minimal notification fixture and substitutes `net.http_post` with a local recorder. It covers lifecycle, schedule changes, retention, permissions, legacy reconciliation, and two-session claim/preparation/finalization races. The dedicated CI job runs it on PostgreSQL 17 without contacting OneSignal or Supabase production.
