# spectarum

## 0.1.0

### Minor Changes

- First release of the command line. `spectarum init` starts a project: it writes the config, a first
  resource, its suite and the runner's files, and installs the packages. `spectarum import` writes
  resources, actions and suites from an OpenAPI 3 document, and with `--update` brings its later changes
  into them without losing yours. `spectarum coverage`
  says which of the document's requests no suite tests, and `spectarum compare` where the API's answers
  differ from the document. `spectarum list` shows every test your suites hold, by tag or
  title, without running them or needing an API. `spectarum doctor` checks a project's setup: the
  packages, the config and its variables, that each API answers and takes the sign-in, and that each
  resource's list can be read. `spectarum sweep` lists the records stopped runs left behind, and
  deletes them with `--delete`. See [Command line](https://spectarum.shamlo.dev/guides/command-line).
