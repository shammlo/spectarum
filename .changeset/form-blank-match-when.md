---
"@spectarum/ui": minor
"@spectarum/playwright": minor
---

Text fields take `notBlank()`, which adds "rejects blank name": a value of spaces only, which browsers let through `required`. `matches("password")` makes a field equal another (a password's confirmation): the valid fill copies that field, and "rejects confirm that does not match password" changes one character. `when` also takes `not`, `in`, `filled` and `empty`, besides `is`.
