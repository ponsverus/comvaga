# Public business profile field audit

Scope: `public.get_public_business_profile(text)`, its JavaScript mapper and
snapshot, public server HTML, metadata/structured data, and client continuation.
Inspected on 2026-12-26. The redundant standalone neighborhood response field was
subsequently removed as described below; the stored address is unchanged.

## Top-level fields

| Returned fields | Consumer |
| --- | --- |
| `id` | Identifies the business for loading sections, favorites and booking. |
| `slug` | Canonical URL, route/snapshot matching, public identity and cache tag. |
| `name` | Visible heading, metadata, structured data and client business label. |
| `about` | Visible business description; metadata fallback and structured description. |
| `phone` | Visible telephone link and structured telephone. |
| `business_type` | Automatic SEO title/description and business group resolution. |
| `business_group` | Service/class/consultation labels and booking presentation. |
| `instagram`, `facebook` | Validated visible social links and structured `sameAs`. |
| `logo_path` | Server logo resolution and client image URL. The snapshot also carries the resolved SEO image. |
| `theme` | Shared visual theme of the preview and full storefront. |
| `announcement` | Visible announcement, once in initial server markup. |
| `formatted_address` | Visible address, structured-data address eligibility and calendar export. |
| `city`, `state`, `street`, `number`, `complement`, `zip_code` | Structured address; city is also used by automatic SEO metadata. |
| `meta_title`, `meta_description` | Explicit metadata overrides, not extra visible content sections. |
| `preview_today_dow` | Correct weekday/highlighting in the preview professional cards. |
| `preview_rating` | Visible business rating and subsequent client rating state. |
| `professional_ratings` | Client professional rating map and rating-refresh protection; IDs associate averages with cards, and positive counts validate the snapshot summaries. Counts are not separately displayed in the current cards. |
| `preview_professionals` | Up to three server-rendered professional cards. |
| `seo_services` | Automatic SEO description when no explicit description/about overrides it and the result fits its limit. The service-name list is not rendered in the compact visual preview. |

## Nested fields

- `preview_professionals`: `id`, `name`, `occupation`, `years_experience`,
  `avatar_path`, `status_key`, `availability`, `total_services`, `rating` all
  feed the preview cards. `avatar_path` becomes a validated `avatar_url` in the
  snapshot. `total_services` belongs to that individual professional.
- `availability`: `day_of_week`, `is_active`, `start_time`, `end_time`,
  `break_start_time`, `break_end_time` feed the weekday summary and break display.
- `professional_ratings`: `id`, `rating`, `count` associate and validate the
  professional rating summaries; the count is not a separate visible metric.
- `seo_services`: `name` is used by SEO metadata; `is_active` filters usable entries.
  These rows contain no professional association, price, duration or booking ID.
  Therefore the preview does not invent professional grouping or booking actions.

The SQL selects up to three active, non-deleted services across the entire
business, limited to active professionals with a user account. It sorts by
effective price descending (valid offer or normal price), then name and ID.
Snapshot/metadata normalization removes repeated names. This selection is
separate from every professional's own service count.

The business table's `neighborhood` remains part of the address calculation in
SQL. The unused standalone JSON field was removed from the RPC, mapper and
embedded snapshot; `formatted_address` still includes the neighborhood. The
editable business address and its cache invalidation trigger are unchanged.

No gallery or written review list is returned by this RPC. No new query,
pagination, gallery/review section, cache trigger or database field was added.
Existing service cache invalidation already covers names, ranking and visibility.

## Cache filter inspection

The live database triggers were checked against this compact response. They
cover business details/address/SEO, public professional cards, weekly hours,
service counts and SEO selection, and rating aggregates. There are no gallery,
written-comment, booking, favorite, or billing triggers for this preview cache.
Service changes still matter without a visual service list because they change
the professional counts and can change SEO metadata. Neighborhood edits still
matter because they change the formatted address. No database change was needed.

The announcement is a single centered phrase without separators throughout the
preview. The full storefront continues to use its existing animated marquee.
