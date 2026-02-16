# Releasing openclaw-pine

This package uses **npm trusted publishing** (OIDC) — no npm tokens are stored in GitHub.

## One-time setup

### Register the trusted publisher on npmjs.com

1. Go to <https://www.npmjs.com/package/openclaw-pine/access> (create the package first with `npm publish --access public` if it doesn't exist yet).
2. Under **Trusted Publishers**, click **Add trusted publisher**.
3. Fill in:
   - **Owner:** `pineai`
   - **Repository:** `openclaw-pine`
   - **Workflow filename:** `publish.yml`
4. Save.

## CI

CI runs automatically on every push to `main` and on pull requests.
It builds and verifies the package across Node.js 18, 20, and 22.

## Publishing a new version

1. Bump the version:
   ```bash
   npm version patch   # or minor / major
   ```
2. Push the commit and tag:
   ```bash
   git push && git push --tags
   ```
3. The `publish.yml` workflow triggers on the `v*` tag, runs CI first, then publishes to npm.
