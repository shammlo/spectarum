---
"@spectarum/core": minor
"@spectarum/playwright": minor
---

A persona may belong to a platform other than `access.platform`: `{ platform: "customer", auth: … }`. A shop
can then test that one customer can't reach another's orders, beside its staff's permissions. A
suite that names a persona, or users with chosen permissions, of another platform than its
resource's is now an error: its requests went out with the default credentials. See
[Accounts of another platform](https://spectarum.shamlo.dev/guides/permissions#accounts-of-another-platform).

A resource's `cleanup` gets `platform(name)`, another platform's client, for records only another API
may delete; `call` with an action of another platform now goes to that platform.

`browser: { userAgent }` on a suite, or in a `matrix`, sets what the browser says it is. For API requests, a
platform's `headers` already did: see
[Which app is calling](https://spectarum.shamlo.dev/guides/configuration#which-app-is-calling-user-agent).
