# Cloudflare media gateway pilot

The initial architecture is Vercel (existing UI and grant API), Neon PostgreSQL,
Cloudflare Hyperdrive with query caching disabled, and a Worker reading private R2.
Render is not part of this plan. The gateway does not add viewer accounts.
The default checked-in configuration fails closed and cannot serve media until configured.

## Local implementation and verification

`npm run test:worker` runs the gateway in workerd/Miniflare with a local native R2
binding and synthetic registry records. It exercises byte ranges, suffixes, HEAD,
seeking requests, HLS child paths, captions, CORS, grant expiry, edition changes,
revocation and missing records. Separate streaming tests exercise cancellation and
abort. Production bundling is checked independently of the fixture entry point.
`npm test` includes these tests. `npm run typecheck` and `npm run build` verify the
existing Next.js application. No test creates provider resources or uploads films.

The production Worker reuses `serveMedia`, signed grants, schema validation and
the existing least-privilege SQL role check. `pg` connects per invocation through
Hyperdrive; no application pool is shared across invocations. Hyperdrive owns the
origin connection and its verified TLS configuration. The existing direct Node
database connection validation is unchanged.

R2 objects are streamed without whole-file buffering, using ETag conditions between
metadata and reads. Response cancellation/request abort cancels the stream pipeline.
Every new request checks the current registry row before opening R2. Database or
configuration failure denies access. No response caching or public origin is used.
There is no proxy for user-supplied URLs. Immutable package keys and relative HLS
references retain the signed URL prefix. Encoding remains an offline operation.

## Step 1: Neon (first owner action)

1. Sign in to Neon and create a Free PostgreSQL project for the pilot. Choose a
   region near the intended Vercel runtime; retain default PostgreSQL unless the
   provider offers a version below 15. Do not enable paid upgrades.
2. Keep the owner connection string private. Do not paste it in chat. Supply it
   through an ignored local environment file when prompted for migration setup.
3. With separate operator/migrator identity configuration, run the existing schema
   dry-run and apply workflow described in `private-staging.md`. Apply `db/roles.sql`
   and provision separate logins for reader, operator and migrator. Neither the
   Worker nor Vercel receives an owner or writer login.
4. Give Hyperdrive the direct Neon reader endpoint. Vercel may use the pooled reader
   endpoint. Verify privileges with the existing reader check before media is enabled.

## Step 2: Cloudflare, only after Neon

1. Review the account's R2 billing activation terms before proceeding. Free included
   usage is not a hard spending cap. Select R2 Standard and create one private bucket.
   Keep r2.dev/public access and public custom domains disabled. No media upload yet.
2. Create Hyperdrive against the direct Neon reader endpoint using private dashboard
   fields. Set `caching.disabled=true` and origin `mtls.sslmode=verify-full`. The
   provider default query cache is unsafe for revocation. Do not enable it later.
3. Configure a scoped read-only Cloudflare API token locally for inspection. Set
   `CLOUDFLARE_ACCOUNT_ID`, `STREAMFRAME_HYPERDRIVE_ID`, `CLOUDFLARE_API_TOKEN` privately,
   then run `npm run worker:preflight`. This command only GETs the fixed Cloudflare
   API and prints pass/fail. It rejects caching, weak origin TLS and non-Neon hosts.
4. Copy `workers/media/wrangler.jsonc` to ignored `wrangler.local.json` in the same
   directory. Replace bucket name and Hyperdrive ID, set the exact Worker HTTPS
   origin, and set `HYPERDRIVE_CACHE_DISABLED=true` only after the preflight passes.
   This variable is a fail-closed acknowledgement, not an API control that disables
   caching. Re-run preflight before every release and after provider configuration
   changes. Provider-side drift cannot be detected from the runtime binding alone.
5. Store a fresh random delivery key (at least 32 bytes entropy) as a Worker secret.
   Later inject the same key into Vercel through its secret environment settings.
   Keep observability/request logging disabled until signed URL redaction has been
   verified; do not record full request paths in external logs.
6. After explicit deployment approval, deploy the production `index.ts` entry only.
   Never deploy `test-entry.ts`; it supplies synthetic records solely to local tests.

## Step 3: Vercel and authorized film acceptance

After separate production-change approval, configure the existing web role with
the Neon reader URL, approved TMDB token/pin, delivery key, exact Worker origin and
independent geo secret required by its current production guard. The player origin
is `https://netflix-clone-beta-six.vercel.app`. Preserve platform deployment protection.

For the first film, approve an exact official Big Buck Bunny edition after validating
duration, full ending credits, attribution, license, codecs and SHA-256. Do not equate
redistribution rights with permission to hotlink Blender's servers. After separate
upload approval, the existing controlled S3 ingestion tooling uploads to private R2;
the delivery Worker has no upload endpoint. Publish only through the existing approved
registry workflow. No local media or private registry records belong in Git.

## External acceptance gates and limits

- Run real Neon privilege/TLS checks and Hyperdrive preflight. Local R2 tests do not
  establish that actual provider permissions are correct.
- Confirm direct and alternate R2 URLs deny unauthenticated GET/HEAD. An R2 binding
  itself is capable of writes, so the Worker code must expose only reads; restrict
  deployment access separately from uploader credentials.
- Test the existing player on desktop, iOS Safari and Android: full movie through
  credits, audio, seeking near the end, resume and interrupted network recovery.
- Verify live range 206/416 behavior, streamed cancellation and error handling.
  Local workerd cannot certify actual edge disconnect behavior or Free CPU usage.
- Revoke an already-played edition and verify the next MP4 range/HLS child request
  fails. Bytes already buffered or an active response are not retroactively revoked.
- Current grants last film duration plus 15 minutes, capped by rights expiry. Fixed
  shorter grants would require player renewal work and are not introduced here.
- Worker country information comes only from provider request metadata. Worldwide
  Blender content can be tested first; restricted territories also require a reviewed
  trusted-country path at Vercel's grant issuer before release.
- Workers Free: 100,000 requests/day, 10 ms CPU/invocation; Hyperdrive Free: 100,000
  SQL statements/day. Each request currently checks privileges and reads a record.
  Measure CPU, Neon compute/egress and SQL volume; do not assume one query per request.
- R2 free allowances and Workers limits are separate. Do not activate paid Workers,
  change billing or relax authorization if limits are reached. Report the blocker.

References: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[Hyperdrive caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/),
[R2 API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/),
[Neon](https://neon.com/pricing), [Blender license](https://peach.blender.org/about/).
