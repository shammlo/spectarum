---
"@spectarum/core": minor
---

`versioned` on a resource says its API refuses a change made from an old version, by `ETag` and
`If-Match`, or by a field: `versioned: { field: "version" }`. Update and patch each get a case where two
people edit one record: the second change must be refused, and the first kept. See
[Two people editing at once](https://spectarum.shamlo.dev/guides/test-plans#two-people-editing-at-once).
