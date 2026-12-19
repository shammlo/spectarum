# Changesets

Every user-facing change to a published package needs a changeset:

```bash
pnpm changeset
```

Pick the affected packages, the semver bump, and write a one-line summary for the changelog.
Private packages (examples) are never published and don't need changesets.
