---
"@spectarum/ui": minor
"@spectarum/playwright": minor
---

Forms inside an iframe. A form spec's `frame` names the iframe, with a CSS selector (`"iframe[name=payment]"`) or a locate (`{ title: "Secure payment" }`), and the fields, their errors, the submit button and the lists a select opens are looked for inside it. Success shows inside the frame or on the page around it. A frame that never loads fails as one, naming it.
