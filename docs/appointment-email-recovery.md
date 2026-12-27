# Appointment email recovery

New booking notices, both cancellation notices and reminders share the existing
`notifications_logs` event and private `notification_deliveries` recipient ledger.
No additional queue table or email provider is introduced. The initial call still
runs immediately after the appointment transaction commits through pg_net.

Newly enqueued events opt into `recovery_enabled`. Historical booking/cancellation
errors are not enrolled or replayed. An existing failed reminder can still be
adopted when its original reminder cron finds it within the eligible time window,
preserving that pre-existing recovery path. A minute cron dispatches at most ten due events (the
internal function accepts a maximum of twenty). Empty queues make no HTTP calls.
Partial indexes cover active due work and expired leases.

Each real HTTP dispatch consumes one of five attempts, including failed transport
before the Edge starts. Every dispatch gets a fresh token and two-minute lease;
the Edge has its existing thirty-five-second overall deadline. Duplicate starts
and stale completions are rejected. Parent notification locks are acquired before
recipient locks. SKIP LOCKED prevents competing dispatchers from taking the same
event. Dispatches created within a transaction are not sent until commit.

Retries wait 60, 120, 240 and 480 seconds, rounded by the minute scheduler, and
respect each recipient's provider Retry-After. Recovery lasts at most twenty-four
hours. Booking notices and reminders additionally stop if the captured appointment
is canceled, rescheduled or has started. Cancellation notices retain the twenty-four
hour window. A long Retry-After is capped by the event's useful lifetime, so expiry
does not leave a task dormant beyond its recovery window.

Accepted recipients are never resent. Remaining recipients reuse the exact frozen
message and OneSignal idempotency key, including when provider acceptance or local
completion was uncertain. Provider acceptance is not proof of inbox delivery.
The existing recipient ledger, transport helper and its consent/tracking policy
remain unchanged. No frontend alert or new administrative email template is needed.

The central keeps the existing `notification:<log_id>` case and email. Managed
transient errors are withheld while recovery is active. Terminal errors and work
overdue by fifteen minutes are visible; other central rules remain unchanged.
The normal central scanner still resolves cases after their signal disappears.
Log cleanup and recipient cascade retention remain unchanged.

## Rollout

1. Apply `20261227225316_recover_appointment_notification_dispatch.sql`.
2. Publish the token-aware `notifications` Edge with its unchanged shared files.
3. Apply `20261227225318_activate_appointment_notification_recovery.sql`.

Expansion preserves legacy service calls only for nonmanaged rows. Managed rows
always require the live dispatch token. There is one signature per recipient RPC;
the new final argument defaults to null only for this legacy transition.
The URL and webhook credential come from this project's existing Vault settings.
P2 requires separate synchronization and must preserve its inactive cron policy.

## Validation

The isolated PostgreSQL suite covers every event, partial success, frozen message
identity, Retry-After, interrupted HTTP/Edge execution, five-attempt exhaustion,
expiry, central behavior, legacy compatibility and two-session races. Its HTTP
extension is a local recorder. The real Edge handler is also exercised with the
same SQL functions and a fake idempotent provider, including an accepted request
whose response is lost. No production appointment, account or email is created.
