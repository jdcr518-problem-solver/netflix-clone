# Private Backblaze playback

StreamFrame can use a private Backblaze B2 bucket for approved packaged HLS editions.
The player requests each segment from B2 using a signed URL issued by the Worker.
The Worker checks the playback grant and rereads the current registry record before
each issuance. It serves playlists and WebVTT itself. Segments never pass through
the Worker. The existing R2 path continues to serve HLS and MP4.

## Provider settings for a later deployment

1. Use a private bucket and a read-only bucket-scoped B2 application key. The
   Worker needs `STREAMFRAME_B2_REGION` and `STREAMFRAME_B2_BUCKET` as variables
   and `STREAMFRAME_B2_KEY_ID` and `STREAMFRAME_B2_APPLICATION_KEY` as secrets.
   Use a separate, narrowly scoped writer for any approved upload.
2. Set `STREAMFRAME_B2_REGION` to the same region on the Next.js server. This
   enables HLS ticket handling only for packaged titles. Preserve the existing
   delivery origin, signing key, and player origin configuration.
3. For the B2 Worker configuration, omit the R2 bucket binding. Preserve the
   existing read-only Hyperdrive binding, verified origin TLS, and disabled query
   caching. Keep request logging off to avoid recording signed paths.
4. For an approved live test, allow signed S3 GET from the exact StreamFrame
   origin in B2 CORS. Allow the `Range` request header and expose `Content-Range`,
   `Content-Length`, and `Accept-Ranges`. Keep anonymous access disabled.
5. Verify unsigned denial, seeking, resume, expiry, revocation, and attribution
   before opening access. Test actual desktop and mobile devices. This transport
   requires an hls.js-capable browser. Native-only HLS and direct MP4 are outside
the B2 path. B2 tickets are bearer URLs, so the B2 path is limited to editions
licensed worldwide. Territory-restricted editions require per-request geographic
enforcement at the media gateway.

Tickets expire within 15 seconds and can be reused until they expire. Revocation
blocks new tickets on the next gateway check. Media already downloaded or in
flight can continue playing. B2 transfers bytes directly to the browser, so
monitor B2 download usage and test the Worker's per-request CPU allowance before
extending the beta.
