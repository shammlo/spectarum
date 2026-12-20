---
"@spectarum/playwright": patch
---

Table suites wait for the table to fetch its rows again after a filter or a range is filled, so rows shown before the filter no longer pass the check. A column's position is read again on each check, so a column a table adds late (a checkbox column once permissions load) no longer makes a check read the wrong column.
