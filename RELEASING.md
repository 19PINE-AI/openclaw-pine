# Releasing openclaw-pine

This package uses **npm trusted publishing** (OIDC) — no npm tokens are stored in GitHub.

## One-time setup

### 1. Create a GitHub environment

1. Go to **Settings → Environments** in the GitHub repository.
2. Create an environment named **`npm`**.
3. Optionally add required reviewers or branch protection rules.

### 2. Register the trusted publisher on npmjs.com

1. Go to <https://www.npmjs.com/package/openclaw-pine/access> (create the package first with `npm publish --access public` if it doesn't exist yet).
2. Under **Trusted Publishers**, click **Add trusted publisher**.
3. Fill in:
   - **Owner:** `19PINE-AI`
   - **Repository:** `openclaw-pine`
   - **Workflow filename:** `publish.yml`
   - **Environment:** `npm`
4. Save.

## CI

CI runs automatically on every push to `main` and on pull requests.
It builds and verifies the package across Node.js 18, 20, and 22.

## Publishing a new version

1. Bump the version:
   ```bash
   npm version patch   # or minor / major
   ```
   This automatically updates `openclaw.plugin.json` and creates a `vX.Y.Z` tag.

2. Push the commit and tag:
   ```bash
   git push && git push --tags
   ```

3. The `publish.yml` workflow triggers on the `v*` tag and:
   - Runs CI (build + verify across Node 18/20/22)
   - Publishes to npm with provenance via trusted publishing
   - Creates a GitHub Release with auto-generated release notes
