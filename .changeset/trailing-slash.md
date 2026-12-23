---
"@spectarum/core": patch
"@spectarum/playwright": patch
---

A resource whose `path` ends in a slash (`/orders/`) has one on every address: `/orders/7/`, as Django
expects. Before, such a path gave `/orders//7`. See
[Resources](https://spectarum.shamlo.dev/guides/resources).
