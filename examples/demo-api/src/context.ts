import type { ErrorFormat } from "./errors.ts";
import type { Customer, Store, User } from "./store.ts";

export interface DemoApiOptions {
  /** Error body format. Defaults to `"drf"`. */
  errorFormat?: ErrorFormat;
  /** Access-token lifetime. Short values let tests exercise 401 → re-login. Defaults to 900. */
  tokenTtlSeconds?: number;
  /** Expose `POST /__reset`. Defaults to `true`. */
  allowReset?: boolean;
  /** Clock override for deterministic tests. */
  now?: () => number;
}

export type ResolvedOptions = Required<DemoApiOptions>;

export interface AppEnv {
  Variables: {
    store: Store;
    options: ResolvedOptions;
    user: User;
    /** The signed-in customer, on the shop's own API. */
    customer: Customer;
  };
}
