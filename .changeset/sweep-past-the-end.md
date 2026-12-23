---
"@spectarum/core": patch
---

`sweep` takes a 404 for the page after the last as the end of the list, as Django REST Framework
answers it. Before, the resource was reported as not read to the end and `report.ok` was `false`.
See [Sweeping what earlier runs left](https://spectarum.shamlo.dev/guides/cleanup#sweeping-what-earlier-runs-left).
