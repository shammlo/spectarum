# Contributing to Spectarum

Thanks for your interest! Spectarum is in early release (0.x), so APIs may still change.
Please open an issue to discuss larger changes before sending a pull request.

## Setup

Requirements: Node.js ≥ 22.12 and pnpm 10 (`corepack enable`).

```bash
pnpm install
pnpm build        # build packages
pnpm test         # unit + demo API tests
pnpm test:e2e     # Playwright suites against the local demo API
pnpm lint         # Biome lint + format check
pnpm typecheck
pnpm api          # rewrite packages/*/api and docs/reference/packages after a public API change (CI checks both)
pnpm pack:check   # install the packed packages into a copy of the quickstart and run it
pnpm mobile all   # the mobile demos on an Android emulator (needs the Android SDK and Appium)
```

## Repository layout

| Path                | What                                                                           |
| ------------------- | ------------------------------------------------------------------------------ |
| `packages/*`        | Published packages: `@spectarum/*`, and the command line, `spectarum`          |
| `examples/demo-api` | Spectarum Store, the local API every example and integration test runs against |
| `docs/`             | Guides: getting started, concepts, the QA walkthrough                          |

## Conventions

- TypeScript strict, ESM only, no `any` in public APIs.
- Every package change needs tests and, if user-facing, a changeset (`pnpm changeset`). A change
  to the docs site worth telling readers about gets a line in `docs/CHANGES.md` instead, under the
  release it ships with (`- New: …` or `- Fixed: …`); both feed the docs' Changelog page. End
  either with a link to the docs that explain the change, as a full `https://spectarum.shamlo.dev/…`
  URL: it works on npm and GitHub, and the Changelog page turns it into a checked link.
- A change to a public API shows in `packages/*/api/*.api.md`: run `pnpm build && pnpm api` and
  commit the reports with it, so the change is reviewed. The same command rewrites the reference
  pages, `docs/reference/packages/*.mdx`, from the doc comments: a doc comment is what users read
  there, so write it for them.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat(core): …`, `fix(demo-api): …`).
- Never commit credentials. Configuration reads secrets from environment variables only.

## Public API and `/internal`

What a package exports from its main entry points (`@spectarum/core`, `@spectarum/core/node`,
`@spectarum/ui`, …) is its public API: `pnpm api` writes it to `packages/*/api/`, and CI fails when
it changes without the reports changing too. Helpers that one Spectarum package needs from another
go through `@spectarum/<package>/internal` instead: they are not public, may change in any release,
and are left out of the API reports. Export a new helper publicly only when users need it, and
document it when you do.

## Releasing

Releases go out from `shammlo/spectarum`, the repository the packages' `repository` fields name,
through `.github/workflows/release.yml`. npm trusts that workflow (trusted publishing), so no npm
token is stored anywhere, and every version carries a provenance statement.

1. Merging a change with a changeset to `main` opens, or updates, a "chore: version packages" pull
   request. It bumps the versions and writes each package's `CHANGELOG.md`.
2. Merging that pull request **stages** every package whose new version is not on npm yet
   (`pnpm release:stage`, which runs `scripts/publish.mjs --stage`), and pushes a tag per package.
3. A maintainer approves each staged version with 2FA, on npmjs.com or with `npm stage list` and
   `npm stage approve <stage-id>`. Only then is it public. Nothing reaches npm without that step,
   even if the workflow or a dependency were compromised. Approve or reject a staged version before
   re-running the workflow: npm doesn't show it until then, so it looks unpublished.

The workflow needs a trusted publisher on each package on npmjs.com (package › Settings › Trusted
Publisher: GitHub Actions, `shammlo` / `spectarum` / `release.yml`), with only staged publishing
allowed (leave "npm publish" unticked), and "Allow GitHub Actions to
create and approve pull requests" in the repository's Actions settings. It does nothing in any
other repository.

A trusted publisher can only be added to a package that exists, so a new package's first version
is published by hand, from a maintainer's machine:

```bash
npm login                 # an account in the spectarum npm org, with 2FA
pnpm install
pnpm version:packages     # the new version, its changelog, and the docs' changelog page
pnpm release              # builds and publishes; npm asks for the 2FA code
```

To hold a package back while the others are released, set `"private": true` in its `package.json`,
and rename its changeset from `.md` to `.held`. Both are needed: the workflow publishes nothing while
a changeset waits, whichever package it is for. To release it, undo both, then follow the steps above.

npm confirms 2FA in a browser. Where it can't open one, run `npm_config_browser=false pnpm release`
and open the link it prints. npm may hold a new version for a few minutes before it shows on the
registry.

Then commit the version change through a pull request, push the tags (`git push origin --tags`),
and add the trusted publishers. When the pull request merges, the workflow finds every version on
npm already and publishes nothing.
