---
"@spectarum/core": patch
---

Two list checks no longer fail on APIs that are right. "Counts its rows in its total" takes a 404 past the last
page as the end of the list, and `ownership` orders a table by the API's own name for a field
(`-created_at` for `-createdAt` with `requestKeys: "snake"`), as the list's own checks do.
