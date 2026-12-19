# Spectarum docs

The documentation site, built with [Mintlify](https://mintlify.com) from this folder: `docs.json`
holds the theme and the navigation, and each page is an `.mdx` file.

```bash
cd docs
npx mint@4.3.156 dev        # preview at http://localhost:3000
npx mint@4.3.156 validate   # the strict build CI runs
npx mint@4.3.156 broken-links
```

- Add a page: create `section/page.mdx` with a `title` and `description` in its frontmatter, then
  list `section/page` in `docs.json`'s `navigation`.
- On the pages listed in `scripts/check-guide.mjs` (getting started, the QA walkthrough, the web
  getting started, first table, form specs and whole-page example), code that names its file in
  the block's title, after the language (`ts spectarum.config.ts`), is checked against
  `examples/` by `pnpm lint`, so those guides never drift from code CI runs. On other pages the title only names the file the
  reader would write: list a page there when its code is meant to be an example's.
- Diagrams are drawn with [pele](https://pele.run): write Mermaid in `docs/diagrams/<name>.mmd`,
  run `node scripts/diagrams.mjs`, and show `assets/diagrams/<name>.svg` and `<name>-dark.svg` in
  a `<Frame>` (see the script's header). `pnpm lint` fails when an SVG is out of date.
- Screenshots of the demo app, and the recording of its signup suite on web Getting started, are
  made by `pnpm docs:screens` into `assets/screens/`; make them again when the demo's pages
  change. The recording needs `ffmpeg` on the PATH.
- Test output goes in `<TestOutput>` and error messages in `<ErrorOutput>`, from
  `snippets/test-output.jsx`: write a line's leading spaces as `\x20`, which MDX keeps.
- Each callout has one meaning: `<Warning>` for what bites (lost data, a run against the wrong
  server, a case that fails for a reason that is not a bug), `<Check>` for what you should see
  after a step, `<Note>` for context (what a page builds on), `<Info>` for a pointer
  or a tip, and the "In short" `<Callout icon="list-checks">` for a long guide's summary.
- A word from the glossary links there with its definition on hover:
  `[<Tooltip headline="Spec" tip="…first sentence of its entry…">spec</Tooltip>](/glossary#spec)`.
  Tooltips hold text only, so the link goes around them; use “” for quotes inside `tip`.
