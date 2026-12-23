---
"@spectarum/core": minor
"@spectarum/ui": minor
"@spectarum/playwright": minor
---

`boundaries: true` on `crudSuite` and `formSuite` checks that a value exactly at each limit is accepted:
a name of 100 characters, a price of 0. The API must also store it whole, and a form's input must be
long enough to type it. See
[Values at the limit](https://spectarum.shamlo.dev/guides/invalid-cases#values-at-the-limit).
