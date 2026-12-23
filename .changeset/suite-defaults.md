---
"@spectarum/core": minor
"@spectarum/playwright": minor
"@spectarum/vitest": minor
---

`suites` in the config turns checks on for every suite at once, for the API and the web apart:
`suites: { api: { unauthenticated: true, permissions: true }, web: { a11y: true } }`. A suite's own
setting wins, `false` included. A suite that cannot be checked, such as one whose resource states no
`permission`, is an error before its tests start. The keyboard check now reaches fields that come after
many others, such as a hundred checkboxes. See
[Checks for every suite](https://spectarum.shamlo.dev/guides/configuration#checks-for-every-suite).
