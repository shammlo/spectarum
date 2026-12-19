# @spectarum/data

Valid, seeded test data from your schemas.

```sh
pnpm add -D @spectarum/data
pnpm add -D @faker-js/faker # optional: only for `faker` hints
```

## In the config

```ts
// spectarum.config.ts
import { schemaData } from "@spectarum/data";

export default defineConfig({ platforms: { … }, data: schemaData() });
```

Resources then need no `sample`: every `create(products)` sends a payload generated from
`create.body`, and an action gets its body from its `body`. `sample`, `dependsOn` and per-call
overrides win field by field, and each test's data is seeded from the run seed and the test, so
`SPECTARUM_SEED` replays it.

| Option     | Default     | What it does                                                                                        |
| ---------- | ----------- | --------------------------------------------------------------------------------------------------- |
| `faker`    | auto        | The faker for `faker` hints; `@faker-js/faker`, loaded when a hint needs it; `false` turns them off |
| `optional` | `"include"` | `"omit"` leaves optional fields out                                                                 |

## On its own

```ts
import { faker } from "@faker-js/faker";
import { generate } from "@spectarum/data";
import { z } from "zod";

const ProductCreate = z.object({
  name: z.string().min(2).max(150).meta({ faker: "commerce.productName" }),
  sku: z
    .string()
    .regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/)
    .meta({ unique: true }),
  price: z.number().min(0).max(10_000),
  status: z.enum(["draft", "published"]).optional(),
});

generate(ProductCreate, { seed: 42, faker, unique: run.unique });
// { name: "Awesome Wooden Pants", sku: "SP-TPHSNIA095FF-W2-17", price: 474.05, status: "draft" }
```

The schema can be a JSON Schema, or any schema with
[Standard JSON Schema](https://standardschema.dev) (zod ≥ 4.2, arktype).

## What it respects

Types, `format` (email, uri, uuid, date, date-time, time, ipv4, ipv6, hostname, base64), `enum` and
`const`, `minLength`/`maxLength`, `pattern`, `minimum`/`maximum` (also exclusive), `multipleOf`, arrays
(`minItems`, `maxItems`, `uniqueItems`, tuples), records, `anyOf`/`oneOf`/`allOf`, `$ref` and nullable
fields. Numbers stay small and positive where the range allows, as a person would type them.

## Deterministic

The same seed gives the same data. Each field draws from its own stream, so adding a field to a schema
leaves the values of the others as they were.

## Hints

Written in the schema with `.meta({ … })`, or as `x-spectarum-…` keywords for libraries that only pass
`x-` keywords through:

| Hint                        | What it does                                                                                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `faker: "person.firstName"` | That faker generator, seeded (pass `faker`)                                                                                                                                         |
| `static: "EUR"`             | Always this value                                                                                                                                                                   |
| `unique: true` / `"label"`  | A run-unique value, shaped to fit the field: `SP-TPHSNIA095FF-W2-17`, `…@example.test`, or digits for a digit pattern (`^07\d{9}$`: the run, worker and counter in the last digits) |
| `file: "image"`             | A small valid file: `image` (PNG), `pdf`, `text`, `csv` or `json`                                                                                                                   |

| `password: { … }` / `true` | A password that meets the rules below |

`z.file()` fields get a file of their media type without a hint.

### Hints without `.meta()`: `zod` from `@spectarum/data/zod`

For Zod schemas, `@spectarum/data/zod` exports `zod`: Zod, where the field constructors also take
the hints, typed. The editor lists faker's generators (the list is built from faker 10 and
needs no faker installed); a misspelled path or hint, or a `static`
value of the wrong type, is a type error. It is named `zod`, not `z`, so a file shows which one it
uses.

```ts
import { password, phone } from "@spectarum/data";
import { zod } from "@spectarum/data/zod";

const UserCreate = zod.object({
  lastName: zod.string({ faker: "person.lastName" }).min(1).max(100),
  email: zod.email({ unique: "email" }),
  currency: zod.string({ static: "IQD" }),
  password: zod.string({ password: password().length(8, 72).digits() }),
  phoneNumber: zod
    .string({ phone: phone().prefix("7").length(10), unique: { scope: "countryCode" } })
    .optional(),
  platforms: zod.array(zod.enum(["admin", "dispatcher"]), { uniqueItems: true }),
  address: zod.object({ city: zod.string({ faker: "location.city" }).max(50) }),
});
```

- `string`, `email`, `uuid`, `url`, `e164`, `number`, `int`, `boolean` and `file` take the hints in
  the options Zod already has, next to Zod's own (`{ faker, error: "…" }`); `array` takes
  `uniqueItems` and `static`. Everything else (`object`, `enum`, unions, …) is Zod's, unchanged.
- They return plain Zod schemas with the hints in their meta, so every method, `.optional()`,
  `zod.infer` and `.meta()` itself work as usual, nested or in arrays.
- It needs `zod` (an optional peer of this package). It is built on Zod 4.6: the options each
  constructor takes are Zod's own types, which Zod does not promise to keep stable, so a Zod
  release that changes them is followed by a release of this entry that adjusts to it.

### Passwords

A pattern can't say "at least one of each kind of character", so write the rules with `password()`:

```ts
import { password } from "@spectarum/data";

const SignUp = z.object({
  email: z.email(),
  password: z.string().meta(password().length(12, 64).uppercase().lowercase().digits(2).symbols()),
});
```

Each method is the fewest of that kind (`digits(20)`: at least 20 digits; `symbols(1, "!?")`:
from those symbols only); leave one out and that kind is not required. Generated passwords meet
every rule, and `@spectarum/core` gives each rule an invalid case that breaks it and keeps the
others: too short, too long, without an uppercase letter, a lowercase letter, a digit, a symbol.

### Phone numbers

A pattern such as `^\d{4,15}$` says what the API accepts, not what a real number looks like. Give
the shape with `phone()`:

```ts
import { phone } from "@spectarum/data";

const Staff = z.object({
  countryCode: z.literal("+964"),
  phoneNumber: z
    .string()
    .regex(/^\d{4,15}$/)
    .meta(phone().prefix("7").length(10).unique()),
});
```

Numbers are the prefix, then digits up to the length (prefix included; default 10). `unique()`
makes the digits the run's unique value, so parallel tests never share a number, and the field
gets a duplicate case like any unique field. `phone()` shapes generated data only: invalid cases
still come from the schema's pattern and lengths. A shape that cannot fit the schema, or leaves
fewer than 6 digits for a unique number, is an error naming the field.

## Options

| Option     | Default     | What it does                                                   |
| ---------- | ----------- | -------------------------------------------------------------- |
| `seed`     | (required)  | The same seed gives the same data                              |
| `unique`   | seeded      | Makes `unique` values; pass `run.unique` inside a test         |
| `faker`    | none        | Needed for `faker` hints                                       |
| `optional` | `"include"` | `"omit"` leaves optional fields out                            |
| `omit`     | `[]`        | Top-level fields to leave out, such as those `dependsOn` fills |
| `label`    | `"data"`    | Names the data in messages: `products.sku: …`                  |

## When it cannot

A field that cannot be generated (a backreference in its pattern, a unique value that cannot fit,
a faker hint without faker) throws a `GenerateError` with the field's path and what to do:

```
products.code: the unique value "sp-tphsnia095ff-w0-4" cannot be shaped to fit a string of at most 4
characters. Set it in `sample`, from `unique()`.
```
