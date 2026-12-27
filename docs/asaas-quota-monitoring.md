# Asaas shared-quota monitoring

The existing monitoring central records two additional signal families:

- `asaas_pool_quota_warning`: a shared pool has reserved at least 70% of its long-window budget.
- `asaas_pool_quota_blocked`: an interactive attempt was refused by a shared minute or long-window budget.

These are application reservation units, not measured Asaas request usage. Worker calls and endpoint/concurrency limits remain separate. Owner-only rate limits do not create these alerts. The four shared pools, costs, and owner limits are read from `private.owner_asaas_action_limits`; their values are unchanged by this migration.

## Capture and delivery

The reservation transaction captures a warning on an accepted reservation crossing/remaining above the warning threshold, or a collective block before any capacity is reserved. The periodic scan also recovers warnings from the counters if an earlier monitoring capture failed. Monitoring exceptions are logged and never turn a quota denial into permission or roll back a valid reservation.

There is no extra table, cron, or Asaas request. Episodes use `private.monitor_occurrences` and the existing `monitor-protections` Edge, OneSignal delivery, claim tokens, and email idempotency keys. The unchanged cron runs every thirty minutes; capture is immediate, but email delivery follows that schedule and the existing queue/retry availability. Provider acceptance does not establish inbox delivery.

## Episode lifecycle

An open episode is unique by signal family, pool, and time-window kind. Repeated signals refresh evidence at most once per minute without rearming the email or replacing its claim/idempotency key. Minute and long-window blocks can coexist because their causes differ.

After the first delivery attempt, the message evidence is frozen so provider retries reuse the same content as well as the same idempotency key. Activity timestamps continue to refresh for episode recovery. Before the first send, evidence may refresh and includes its own detection timestamp.

A recovered episode remains open while its email is pending or sending, so a short-lived block is still reported. After provider acceptance:

- warnings resolve below 60%, providing hysteresis around the 70% warning threshold;
- blocks resolve when the largest supported action in that pool fits again and there have been at least 31 quiet minutes (thirty minutes plus the evidence-update interval). This also covers mixed-cost actions in the maintenance pool.

Resolved episodes remain in the history. A later event can create a fresh episode and email identity. Existing monitoring cases, their resolution rules, and delivery-claim functions are unchanged.

## Validation

`tests/unit/asaas-quota-alerts.test.mjs` checks the approved texts, structured evidence, and the absence of cedilla/tilde letters in the new messages. `tests/unit/monitor-quota-dispatch.test.mjs` runs the actual Edge handler with mocked database and email transport; it also preserves the old notification template and failure/finalization paths.

Run `tests/postgres/asaas-quota-monitoring.sql` only in an isolated database with the application schema and this migration applied, using `psql` with `ON_ERROR_STOP=1`. It uses transactional fixtures and rolls back. It covers thresholds, all action costs, both shared windows, owner-only limits, episode recurrence, pending-email recovery, claim preservation, and injected monitoring-storage failures. It does not send email or call Asaas.
