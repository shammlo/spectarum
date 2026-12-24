# @spectarum/data

## 0.1.1

### Patch Changes

- Updated dependencies
  - @spectarum/core@0.2.0

## 0.1.0

### Minor Changes

- First release. Valid, seeded test data from a resource's schemas, respecting types, formats,
  enums, lengths, patterns and ranges, plus hints written with `.meta()` (`unique`, `faker`,
  `password()` rules, …), with unique values for digit-only patterns and `phone()` for phone numbers;
  the same seed gives the same data. `@spectarum/data/zod` exports `zod`, Zod with the field
  constructors taking those hints, typed: `zod.string({ faker: "person.lastName" })`. `@faker-js/faker`
  is a dependency. `loadFaker()` finds an installed `@faker-js/faker`.
  `FakerPath`, the type of a `faker` hint (faker's generator names), is also exported from `@spectarum/data`. See [Generated data](https://spectarum.shamlo.dev/guides/generated-data).

### Patch Changes

- Updated dependencies
  - @spectarum/core@0.1.0
