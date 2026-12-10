# GitHub sign-in

The Worker serves the bundled editor files and uses a GitHub App to read maps on behalf of each signed-in collaborator. The collaborator signs in on GitHub. The editor keeps their session in an encrypted HttpOnly cookie on its own origin. Map data stays in GunFight-Maps.

## Provisioning

1. Create a free Cloudflare Worker to get a `workers.dev` address.
2. Register a GitHub App in the repository owner's account. Set its callback URL to the Worker origin followed by `/auth/callback`. Keep user access tokens expiring and set repository **Contents** to **Read and write** so the map board can save lists (map reading only needs Read-only). Install it only on the private **GunFight-Maps** repo.
3. Run `node auth/build.mjs <output.mjs>` and deploy the output as a Worker module. `SITE_ORIGIN` is the exact Worker HTTPS origin without a trailing slash. Set `GITHUB_CLIENT_ID` as the app's public client ID. Set `GITHUB_CLIENT_SECRET` as a Worker secret in the dashboard. Keep it out of source and chat. The Worker derives an origin-bound cookie encryption key from the client secret, so rotating the secret invalidates existing sessions.
4. Sign in from the Worker URL as the owner and as an invited collaborator, using each person's own account. Verify that an account without repo access cannot load maps. Confirm that each collaborator can see the other's pushed checkpoints.
5. Set `signInSite` in `sign-in.js` to the verified Worker HTTPS origin. The current GitHub Pages URL remains the landing page.
