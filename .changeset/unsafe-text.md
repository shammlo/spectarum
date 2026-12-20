---
"@spectarum/playwright": minor
---

`formSuite` takes `unsafeText`, which adds "shows unsafe text as text": text that runs if a page treats it as HTML (`<img src=x onerror=…>`) is saved through the form's plain text fields, and must not run, on the form's page and on `shownAt`, where it must show as text.
