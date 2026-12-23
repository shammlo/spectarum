---
"@spectarum/core": minor
---

Two checks of limits. `pagination: { maxSize: 100 }` on a list or a table asks for one row more than a
page may hold, which the API must refuse or cut to 100. `rateLimitCase` sends one request, such as a
wrong password, until the API refuses it, and fails when it never does. Requests take `retry: false`,
so a 429 can be tested on a platform that retries. See
[Pages](https://spectarum.shamlo.dev/guides/suites#pages) and
[Too many requests](https://spectarum.shamlo.dev/guides/permissions#too-many-requests).
