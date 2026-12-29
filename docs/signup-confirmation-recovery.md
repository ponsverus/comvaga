# Initial signup confirmation recovery

A dedicated Auth metadata trigger creates one private signup_confirmation_jobs row in the same transaction as a NEW trusted signup account. Native admin creation writes app_metadata after its insert, within that transaction; the existing profile/onboarding trigger is unchanged. Account/profile creation rolls back if registration fails. Only the signup Edge sets the app_metadata enrollment marker; historical accounts are never enrolled. Onboarding rules and passwords are unchanged.

## Processing

The signup response remains generic HTTP 202. Immediate dispatch is best effort; a one-minute cron dispatches only due work. The worker claims one job at a time using SKIP LOCKED, a fresh token and a two-minute lease. Expired or superseded attempts cannot finalize the job.

Without frozen content, the worker calls native auth.resend. The verified signup hook persists the complete email and key before acknowledging Auth, without sending to OneSignal inside the Auth transaction. Before provider delivery the worker checks the COMMITTED native token, address, confirmation state, claim and expiry. Other Auth actions retain their existing sender.

## Visitor origin and native rate limits

The signup Edge validates the ingress-controlled `cf-connecting-ip` once and uses that same address for admission and the background handoff. Body fields, `x-forwarded-for` and caller-provided `sb-forwarded-for` never choose a visitor origin. The service-only `record_signup_confirmation_origin` RPC stores the address once in the existing private job, before immediate dispatch. A competing claim waits for this handoff without spending an attempt. If account creation succeeded but origin recording was interrupted, the existing refresh releases the job after two minutes without inventing an address; legacy jobs also retain this fallback.

When native link preparation is required, the worker creates a request-scoped Auth client with a supported `sb_secret_` key and `sb-forwarded-for`. It never changes the shared administrative client's headers. The same forwarding helper is used by sign-in. Missing forwarding credentials fail preparation instead of silently placing known origins in the server bucket. Supabase's **Enable IP address forwarding** setting must be enabled in each project; this is a gateway setting, not a database migration. The owner has confirmed it for Comvaga. P2 remains inactive and must have the setting checked before activation.

An origin is usable for fifteen minutes. Claims omit expired addresses and the existing worker refresh scrubs them; terminal transitions scrub them immediately. No visitor IP is added to Auth metadata, browser responses, provider messages, delivery logs or central evidence. No new table, scheduler or email rule is introduced. Native per-origin limits and the project-wide email limit still apply, and people sharing a network still share that network's bucket.

Uncertain responses reuse the exact HTML, recipient, policy and key. Retries never regenerate the native link after a send attempt. Acceptance requires a provider message ID and is not proof of inbox delivery. Confirmed, deleted or address-changed accounts stop pending work; hard deletion cascades to the private job.

## Lifetime and retries

The owner confirmed native Email OTP Expiration as **600 seconds**. Keep the Vault value SIGNUP_CONFIRMATION_OTP_EXPIRY_SECONDS aligned with Auth settings. Each frozen message uses the signed native hook timestamp and a thirty-second safety margin.

At most five executions may claim the job. Waits are 30, 60, 90 and 120 seconds, subject to the minute cron and provider Retry-After. Expiry may stop work earlier; the administrative message distinguishes that from five exhausted attempts.

The dedicated credential is generated inside Vault as SIGNUP_CONFIRMATION_WORKER_SECRET. Service-only RPCs verify it; the frontend receives no credential.

## Monitoring and privacy

Terminal failures and jobs overdue by fifteen minutes share one central case per job. Evidence freezes after the first central email attempt. Accepted/canceled jobs resolve an already accepted alert or cancel an alert that was never attempted; in-flight central email ownership is preserved.

Intermediate queued failures are logged with signup_job_id metadata and do not open one central case per retry. Other Auth failures retain their existing behavior. Alerts contain only safe reason categories and internal job/case IDs.

Frozen native links and OTPs are private bearer material, never passwords. Terminal outcomes clear them immediately. Terminal jobs have thirty-day retention; existing Auth logs keep their ninety-day retention. Active, due, lease and retention indexes bound recurring work.

## Rollout

1. Apply 20261227185454_signup_confirmation_outbox.sql.
2. Publish auth-email, monitor-protections and process-signup-confirmations with matching shared files.
3. Apply 20261227185815_activate_signup_confirmation_recovery.sql to create the dedicated Vault entries and minute cron.
4. Publish signup with the enrollment marker and immediate dispatch.
5. Merge the validated generic frontend notice.

Existing JWT flags, crons and financial limits remain unchanged. The new worker uses its own credential. P2 is outside this rollout and requires separate synchronization with its own URL/credential and inactive cron policy.

## Validation

Unit tests use the real worker, Auth renderer, logger and transport with fake services. Guarded PostgreSQL tests cover atomicity, roles, stale claims, expiry, monitoring and two-session ownership. Native integration uses disposable Supabase Auth v2.200.0, PostgreSQL, the signed Edge hook and a local fake provider: passwords remain unchanged, native links confirm the original account, uncertain responses preserve identity, and deleted accounts stay deleted.

Existing notification SQL tests, frontend tests, lint, build and Edge type checks remain required. No artificial account or email is needed in production.

The native-origin integration exhausts a shared server bucket, verifies that forwarded visitor buckets remain independent, and verifies that one visitor still reaches its own limit. It uses nonexistent recipients, so no account or email is created. GoTrue's local forwarding middleware is exercised; the hosted gateway's secret-key checks and each project's dashboard setting remain deployment prerequisites.

Unused preparation can be renewed if native Auth rolled back its token update or if the link expired before any provider attempt. Once send_started_at is set, content/key replacement is prohibited; expiry or native token replacement stops that work instead of issuing an unsolicited replacement message.

Supabase grants the project role TRIGGER and REFERENCES on auth.users but retains its ownership. The Auth trigger is documented on private.enqueue_signup_confirmation; COMMENT ON TRIGGER on that managed table requires the Auth owner. The SQL tests apply the expansion under a non-superuser role with equivalent Auth permissions.

Native integration also runs GoTrue with a non-superuser Auth schema owner, so cross-schema trigger execution is tested separately from the worker service connection.
