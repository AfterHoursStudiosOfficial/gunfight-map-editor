# GunFight Map Editor

- When `@probablynotarussianspy` asks for a website change, the request includes committing, pushing, and publishing the completed change. After verification, push to `main` or open a pull request targeting `main` from a branch in this repository. GitHub processes his pull request automatically, including drafts. Cloudflare deploys `main`.
- Run `node auth/build.mjs auth/dist/worker.mjs` and `node --check auth/dist/worker.mjs` before publishing. Keep the generated bundle out of the commit. Check the live editor after deployment and report any failure.
- Put real map files and previews in the private `AfterHoursStudiosOfficial/GunFight-Maps` repository. Keep map assets and credentials out of this public repository.
