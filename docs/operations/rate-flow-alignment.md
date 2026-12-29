# Rate limits and resumable daily billing reviews

Client-selected batches create one appointment per service, so normal client batches
are capped at ten items in selection, confirmation and the RPC. The existing ten
appointments per client per minute trigger remains authoritative, including earlier
bookings in that minute and concurrent requests. Assisted booking keeps its existing
separate policy. No duration, schedule or overlap rule is relaxed.

`private.external_service_cooldowns` contains at most three scope rows. A subscription
value-sync 429 releases the same worker's unstarted reservations without spending
attempts and pauses subsequent value syncs across invocations. It does not claim to
serialize every Asaas endpoint or cancel requests already in flight. Ordinary errors
still use the existing reconciliation and retry ownership checks.

The alert sender preserves Retry-After in `email_next_attempt_at` and pauses its
scope. It retains the same provider idempotency key. Accepted alerts are never
reclaimed as retries. Storage 429 responses preserve their retry delay, stop the
current batch and remain pending. They are separate from proven deletion failures
and uncertain network results. Two observed provider pauses open one distinct
central incident; normal retry work continues. Recovery preserves the incident's
email claim and the original evidence. The first two pause observations remain in
the queue's existing thirty-day terminal-history retention.

## Daily review workflow

The existing daily cron starts one Sao Paulo daily cycle in
`private.billing_overdue_cycles`. UUID keyset traversal has a frozen upper bound;
a business created during traversal is guaranteed coverage on the next daily cycle.
Each continuation runs only this workflow, never the generic billing worker stages.
A cycle is not complete merely because one Edge slice returned HTTP 200.

Phases are explicit: page through current charges, verify overdue candidates, suspend,
confirm inactive state, page through future charges, then check/delete each candidate.
Each page is reconciled through the existing charge RPC. Only candidate IDs and future
due dates, page position, cumulative counts and bounded safe error evidence are kept
as workflow state. Financial records, payment history and pg_cron logs keep their
existing sources of truth. The current business and provider identity are checked
again at each step. Provider payment status is checked again before a mutation.

A claim token and two-minute lease fence checkpoints and dispatches. Mutation
permission renews the lease and rechecks local subscription eligibility without
clearing prior errors. External requests use their existing individual deadlines and
an eighty-second slice deadline; database calls have eight-second timeouts. A lost
provider response is reconciled on retry, never treated as proof that the financial
operation failed. Repeating a finished page or a local upsert is safe. No transaction
is held across a provider request.

Normal unfinished slices dispatch their continuation immediately. A minute cron
`continue-overdue-subscription-scan` performs an indexed recovery check only; it calls
the Edge only for due unfinished work after a lost dispatch, expired lease or provider
pause. It does not call an empty worker every minute. Both it and its supervision
policy inherit the daily scheduler's activation, so P2 remains paused. Operators who
intentionally pause the workflow must pause the daily job, the recovery job and both
corresponding supervision policies.

Provider throttling defers work without consuming business-failure retries. After
three consecutive confirmed step failures, the cycle retains evidence, flags that
business as failed and proceeds to the remaining businesses; the next daily review
can inspect it again. Cycle failures, overdue completion and stalled progress feed
the existing central. One case represents the logical cycle issue. Proven complete
success closes a pending/accepted case under the existing email-ownership rules;
cycles containing failed businesses remain available for human review. Source
retention never deletes a cycle with an open case. Completed cycles otherwise retain
thirty days of state and evidence, using the existing daily cleanup.

## Validation and rollout

`tests/postgres/rate-flow-alignment.mjs` uses isolated PostgreSQL and a local HTTP
recorder. It tests provider deadlines, unchanged message identity, Storage pause
classification, episode recovery, RPC batch rejection, lease takeover, concurrent
claims, completion, paused scheduling and grants. Unit tests execute the actual daily
workflow and provider helpers against a simulated provider, including multi-page
continuations, payments during work and lost mutation responses. They make no live
Asaas requests, create no real bookings and send no emails.

Apply schema migrations first, publish the affected Edge dependency closures with
matching shared files, then activate continuation/supervision. Existing front-end
checks and all Edge type checks run in CI. The recovery cron adds one inexpensive
SQL check per minute; Edge invocations occur only for actual pending work. More
slices add dispatch/checkpoint overhead without removing the necessary provider work.
