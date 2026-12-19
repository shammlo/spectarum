import type { Faker } from "@faker-js/faker";

type Generators<M> = {
  [F in keyof M & string]: F extends `_${string}` ? never : M[F] extends () => unknown ? F : never;
}[keyof M & string];

/**
 * Every faker generator a `faker` hint can call: `"person.lastName"`, `"internet.email"`. Only
 * those that need no arguments, since the hint calls them with none.
 */
export type FakerPath = {
  [M in keyof Faker & string]: M extends `_${string}`
    ? never
    : Faker[M] extends object
      ? Faker[M] extends (...args: never[]) => unknown
        ? never
        : `${M}.${Generators<Faker[M]>}`
      : never;
}[keyof Faker & string];
