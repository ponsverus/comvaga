# Scheduled routine supervision

The existing central fiscal (`monitor-protections`, every thirty minutes) reads
`private.routine_monitor_policies` and the existing pg_cron job/history tables.
There is no new scheduler, execution-history table, provider ledger or worker.
Policies do not change domain retry limits, restart jobs or stop them after an alert.

## Sources and scope

- `private.routine_monitor_policies`: one administrator-only row per named routine.
  Contains alert thresholds and elapsed-time tolerances, not copies of cron schedules,
  commands, active flags, individual runs or provider results.
- `cron.job`: current job configuration. An enabled supervision policy expects one
  matching, active job. A missing, duplicated or disabled job is a distinct issue.
- `cron.job_run_details`: SQL execution evidence. Successful empty work is success;
  failed runs count toward the failure threshold; unfinished work beyond its allowed
  age is unconfirmed, not counted as another confirmed failure.
- `private.monitor_occurrences`: existing incident and email ledger. Initial evidence
  is frozen, later observations replace a bounded `latest` object, and successful
  recovery keeps a durable checkpoint even after cron's thirty-one-day retention.

For a cron that dispatches an Edge, this supervision proves only SQL dispatcher
health. Existing domain evidence still determines external completion: billing
worker runs/events, signup jobs/Auth delivery logs, notification deliveries and the
Storage queue. No HTTP dispatch success is relabeled as payment, email or file
completion. No domain limit is copied into the new policy table.

## Initial policies

| Routine | Failed executions for an alert | Maximum time without SQL success |
| --- | ---: | ---: |
| appointments | 2 | 45 minutes |
| delete (daily log retention) | 1 | 26 hours |
| cleanup-cron-run-history | 1 | 26 hours |
| expire-stale-billing-checkout-sessions | 2 | 45 minutes |
| monitor-protections | 2 | 90 minutes |
| notification-deliveries | 3 | 10 minutes |
| process-billing-events | 2 | 150 minutes |
| process-storage-delete-queue | 2 | 45 minutes |
| signup-confirmations | 3 | 10 minutes |
| suspend-subscriptions-after-two-overdue-charges | 1 | 26 hours |

All use a two-minute unfinished SQL run tolerance. These are alert thresholds, not
retries. Actual notification latency also includes the fiscal's existing thirty-
minute cadence and the central sender. Daily jobs report the first failed run,
rather than waiting another day for a second failure. Current SQL jobs have short
statement deadlines; the longer tolerance avoids treating normal execution as stuck.

A failure streak consists of confirmed failures after the latest success or the
current supervision epoch. Unfinished runs are not added to that count. A separate
maximum-success-age rule detects missing execution even when there is no failed row.
The age is elapsed time, independent of session timezone or daylight-saving changes;
actual schedules remain controlled by pg_cron (currently GMT in Comvaga).

Activation starts an observation epoch, avoiding retrospective alarms for historical
failures. Each project seeds `monitoring_enabled` from its observed job activation:
Comvaga's ten active jobs are supervised; P2's paused jobs remain unsupervised and
paused. Later disabling a production cron alone is detectable because its supervision
policy remains enabled. To deliberately pause both, as postgres:

```sql
update private.routine_monitor_policies
set monitoring_enabled = false
where routine_name = 'delete';
-- Separately perform the intended administrative cron change.
```

Re-enabling supervision automatically starts a fresh epoch. It never enables the
cron job. Policies are in the private schema with RLS and no client/service grants.
New routines require an explicit policy; there is no automatic enrollment by name.

## Episodes, recovery and email ownership

One case represents an uninterrupted unhealthy episode. Changing from consecutive
failures to overdue execution, or deleting old cron history, does not create another
email. Original failed-run IDs, baseline time and thresholds remain in initial
evidence. Raw SQL commands and return messages are not copied into emails.

A subsequent successful SQL execution while the job configuration is healthy proves
recovery. Merely reactivating a job, time passing or deleting history does not.
A new failure episode after a successful interval gets a fresh case/provider key.
Manual resolution suppresses that same episode until a new successful baseline or
an explicitly re-enabled supervision epoch.

The existing sender's claim token and provider idempotency key remain valid during
recovery. An in-flight or uncertain send is allowed to reconcile; the incident closes
once accepted. A pending, never-attempted email can be closed before delivery after
proven recovery. Only immutable initial evidence enters the email payload, preserving
identical retries under the existing provider key.

The fiscal is a shared infrastructure dependency. It cannot alert in real time while
it or PostgreSQL is stopped. Its own cron history can be evaluated when it resumes;
continuous detection of total database/fiscal outages requires an independent monitor.
This change does not claim that external coverage.

## Independent completion and central sources

`appointments` now starts completion-only batches. Its dedicated
`continue-appointment-completion` job resumes at most one existing batch per minute;
it respects a disabled parent and shares the original per-family transaction lock.
`continue-database-tasks` resumes retention only. Retention phases are unchanged.
`reconcile-notification-logs` preserves the previous 15-minute email reconciliation
work independently. The existing minute-level notification job owns reminders.
The old mixed public wrapper is removed after its cron caller is replaced.

The central scans 15 fixed sources in isolated subtransactions, including seven
domain collectors with their original predicates and priority. It stores one bounded
checkpoint per source in `private.monitor_source_state`; this is not another log or
queue, so it does not need a new cleanup job. Two consecutive failed observations
open one `monitor_source_failure` incident per episode in the existing central.
Only SQLSTATE and safe timestamps enter that incident, never a raw error message.

A source returning no signals is successful. Success of another source cannot close
its incident. A successful scan of the failed source proves supervision recovery,
not recovery of the underlying business work. Existing sender claims, immutable
email evidence, manual acknowledgements and one-email-per-episode rules remain.
Overlapping central scans cannot overwrite newer outcomes. SQL cancellation and
failures of the checkpoint store still fail the cron call rather than being hidden.

New schedules and supervision inherit the existing parent configuration. P2 remains
disabled. No frontend flow or shared Edge utility changes are needed.

## Rollout and tests

### Periodic schedule offsets

Periodic SQL jobs keep their frequencies but start at distinct minute offsets:

| Job | Minutes within each hour |
| --- | --- |
| `appointments` | 00, 15, 30, 45 (unchanged) |
| `reconcile-notification-logs` | 01, 16, 31, 46 |
| `expire-stale-billing-checkout-sessions` | 02, 17, 32, 47 |
| `process-storage-delete-queue` | 03, 18, 33, 48 |
| `monitor-protections` | 04, 34 |
| `process-billing-events` | 06 |

The seven minute-level checks and all daily schedules retain their existing timing.
Across the current 16 jobs this reduces the maximum scheduled starts in one minute
from 13 to 8, with the same 10,539 daily invocations when all jobs are active.
This spreads starts; it does not guarantee at most eight running jobs if executions
overlap for longer. External Edge concurrency also retains its own controls.

The migration uses `cron.alter_job` with only `schedule`, preserving job IDs,
commands, active flags, monitoring policies and timezone. Missing or ambiguous
job names abort the change atomically. P2 stays disabled. The longest transition
gap remains below each existing supervision tolerance; no policy reset is needed.

1. Apply `add_routine_monitor_policies`; the table is initially empty and emits no cases.
2. Publish `monitor-protections` with `routine-alerts.ts`, preserving its existing
   authentication, shared email transport and all other alert formatters.
3. Apply `activate_routine_supervision`; seeds project-appropriate policies and hooks
   their refresh into the existing fiscal without altering cron schedules or activity.

`tests/postgres/routine-supervision.mjs` applies the real migrations to a disposable
PostgreSQL database and uses a local HTTP recorder. It tests failure streaks, missing
runs, unfinished work, empty success, disabled/missing jobs, P2 activation, retention,
manual acknowledgement, recovery, recurrence, sender claims, timezone and concurrency.
Unit tests verify email formats, validation, no cedilla/tilde letters in new texts,
and unchanged provider payload after later observations/recovery. CI also continues
all existing native Auth, email delivery, Storage and frontend checks.
