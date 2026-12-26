# Showcase preview cache

The public HTML response remains cached on Vercel for five minutes. Successful
responses and canonical redirects carry `Vercel-Cache-Tag: showcase:<slug>`.
The preview content, browser loading flow, and appearance are unchanged.

After public fields change, database triggers queue a signed POST to
`https://comvaga.com.br/api/showcase-cache`. `pg_net` sends it only after commit.
Business details (including logo and theme), team data, weekly availability,
service counts/ranking, and review ratings are covered at the source, including
changes made by Edge Functions, administrative SQL, and cascading operations.
Old and new business slugs are included when relevant. The transaction-local
deduplication marker avoids multiple purges for a weekly schedule edit. It rolls
back with the queued request and does not persist between transactions.

The server verifies a purpose-specific HMAC, a five-minute timestamp window, and
a bounded list of slugs before calling Vercel's `dangerouslyDeleteByTag`.
Hard removal is deliberate: after the purge propagates, a new request waits for
fresh HTML instead of receiving stale HTML during background revalidation. The
operation is scoped to the production deployment and those specific tags, never
the whole project. No token or signing secret is sent to the browser. The
existing `seo_proxy_secret` in Vault and `SEO_PROXY_SECRET` on Vercel must match;
the signing purpose differs from the existing SEO IP proxy protocol.

There is a short asynchronous delivery/propagation window. A response already
delivered to a browser is not changed. Time-dependent opening status still uses
the normal TTL; it does not require scheduled purges.

Cache failure never rolls back or reports failure for a successful business edit.
Queue failures produce a PostgreSQL warning. Delivery results remain in
`net._http_response` for its normal retention; server purge failures are logged
in Vercel. Failed delivery is not retried automatically: the five-minute TTL is
the bounded recovery path. Expired signatures and requests on preview deployments
cannot purge the production cache. No new cron, table, column, or Edge is needed.

Deploy the Vercel handler before enabling the database migration. This migration
belongs to Comvaga only; P2 is not changed. A clone needs its own destination and
server-only configuration before enabling these triggers.

The production Vercel Firewall has a custom bypass rule restricted to **POST
`/api/showcase-cache`**, placed **after** the existing global IP rate-limit rule.
It skips browser bot challenges for this server-to-server webhook. It does not
disable the Firewall, change other routes, bypass system-level mitigations, or
replace the handler's HMAC checks. Without this rule, the enabled Bot Protection
challenges `pg_net` and returns HTML with HTTP 429 before the handler can run.
Keep the existing global rate limit ahead of this rule when editing Firewall
configuration. No automation bypass secret or project-wide exemption is used.

## Verification

- `node --test tests/unit/showcase-cache.test.mjs tests/unit/public-seo.test.mjs`
- In an **empty isolated PostgreSQL database** with pgcrypto available:
  `psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/database/showcase-cache.sql`
- Run lint, build, component tests, and flow tests before deployment.
- In production, warm a showcase URL, send a signed purge through the private
  database helper, inspect the matching `net._http_response`, and verify that
  the next requests regenerate and then cache the public HTML. This requires
  no changes to customer records. Do not log secrets or request signatures.

Production verification on 2026-12-26: the signed database request returned 204;
the public URL changed from `HIT` before the purge to `REVALIDATED` on the first
request afterward and `HIT` on the next one. No customer data was edited.
