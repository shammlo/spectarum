---
"@spectarum/core": minor
---

`crudSuite(…, { protectedFields: true })` checks a request cannot set a field that is not its to set,
such as `role`, `ownerId` or `createdAt` (mass assignment). Each field the response schema has and the
body does not is added to a valid create, update and patch, which must refuse it or leave the field
alone. See
[Fields a request must not set](https://spectarum.shamlo.dev/guides/permissions#fields-a-request-must-not-set).
