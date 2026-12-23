---
"@spectarum/core": minor
"@spectarum/playwright": patch
"@spectarum/vitest": patch
---

`crudSuite(…, { ownership: true })` checks a user cannot reach another user's record. One user makes
it; another with the same permissions must be refused each operation and action on it, and not find
it in the lists. `as([...], { user: "ben" })` gives a second user with the same permissions. See
[Records that belong to one user](https://spectarum.shamlo.dev/guides/permissions#records-that-belong-to-one-user).
