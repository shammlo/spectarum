# Docs changes

What changed on the docs site in each release, for the Changelog page: scripts/changelog-docs.mjs
reads it with the packages' CHANGELOG.md files. Add a line under the release the change ships
with, starting `New:` or `Fixed:`, and end it with a link to the page it is about, as a full
https://spectarum.shamlo.dev/… URL. Changes to a package's behaviour go in a changeset instead.

## 0.2.0

- New: a Changelog page, with every release of the packages and of these docs.
- New: "A form inside an iframe" in the React example: the card form an order page embeds, tested with `frame`. See [the example](https://spectarum.shamlo.dev/web/react-example#a-form-inside-an-iframe).
- New: "When the API describes its own table" says what each field of a `meta` document is checked for, with the demo's customers. See [the section](https://spectarum.shamlo.dev/guides/suites#when-the-api-describes-its-own-table).
- Fixed: the options pages, the cheat sheet and the generated reference keep a centred column on large screens, instead of filling the window and hiding the page outline. See [the cheat sheet](https://spectarum.shamlo.dev/cheat-sheet).
