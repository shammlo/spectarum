import type { AuthStrategy } from "../http/auth.js";
import type { HttpClient } from "../http/client.js";
import type { ItemOf } from "../resources/client.js";
import type { Resource, ResourceDefinition } from "../resources/resource.js";
import type { Overrides } from "../session/factory.js";

/** What `provision` receives: everything it needs to create one user. */
export interface ProvisionContext {
  /** Exactly the permissions the user must have, sorted. */
  readonly permissions: readonly string[];
  /**
   * Creates a record with the default credentials, deleted when the worker finishes:
   * `await create(roles, { permissions })`. Dependencies are created too.
   */
  create<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    overrides?: Overrides<TDef>,
  ): Promise<ItemOf<TDef>>;
  /** A value no other worker or run uses, e.g. for an email. */
  unique(label?: string): string;
  /** The access platform's client, with the default credentials. */
  readonly http: HttpClient;
}

/**
 * How Spectarum gets users with an exact set of permissions, so it can test that each
 * operation needs what it says, and nothing it does not. Give `permissions`, `provision` and
 * `login` together; where users cannot be created through an API, `personas` alone.
 */
export interface AccessDefinition<TCredentials = unknown> {
  /** The platform whose users are provisioned, e.g. `admin`. */
  readonly platform: string;
  /**
   * Every permission there is: a list, or read from the API. "Everything except P" grants all
   * of these but P.
   */
  readonly permissions?:
    | readonly string[]
    | ((context: { readonly http: HttpClient }) => Promise<readonly string[]>);
  /**
   * Creates a user with exactly `permissions` and returns what `login` needs. Create it with
   * `context.create` so it is cleaned up. Called once per worker for each permission set.
   */
  provision?(context: ProvisionContext): Promise<TCredentials>;
  /** How a provisioned user signs in, e.g. `(user) => auth.login({ path, credentials: user })`. */
  login?(credentials: TCredentials): AuthStrategy;
  /**
   * Fixed accounts, by name, for when users cannot be provisioned (an external identity
   * provider). Suites then say what each persona may do: `personas: { viewer: { create: 403 } }`.
   *
   * @example
   * personas: {
   *   viewer: auth.login({ path: "/auth/login", credentials: { email: env("VIEWER_EMAIL"), password: env.secret("VIEWER_PASSWORD") } }),
   *   // An account of another platform's:
   *   lena: { platform: "customer", auth: auth.login({ path: "/auth/login", credentials: { … } }) },
   * }
   */
  readonly personas?: Readonly<Record<string, Persona>>;
}

/**
 * A fixed account: how it signs in, on the access platform or, with `platform`, on another one: a
 * shop's customers sign in to an API of their own, beside its staff's.
 */
export type Persona = AuthStrategy | { readonly platform: string; readonly auth: AuthStrategy };

/** A persona's platform and sign-in. */
export function personaOn(
  persona: Persona,
  platform: string,
): { platform: string; auth: AuthStrategy } {
  return "auth" in persona ? persona : { platform, auth: persona };
}

/**
 * Declares how to provision users for permission tests.
 *
 * @example
 * access: defineAccess({
 *   platform: "admin",
 *   permissions: async ({ http }) =>
 *     (await http.get("/permissions", { expect: 200 })).body.map((p) => p.codename),
 *   provision: async ({ create, permissions, unique }) => {
 *     const role = await create(roles, { name: unique("role"), permissions });
 *     const email = `${unique("user")}@example.test`;
 *     await create(users, { email, password: "Pa55word!", roleId: role.id });
 *     return { email, password: "Pa55word!" };
 *   },
 *   login: (credentials) => auth.login({ path: "/auth/login", credentials }),
 * }),
 */
export function defineAccess<TCredentials>(
  definition: AccessDefinition<TCredentials>,
): AccessDefinition<TCredentials> {
  const problems: string[] = [];
  if (typeof definition?.platform !== "string" || definition.platform === "") {
    problems.push("`platform` must name a platform");
  }
  const provisioning = ["permissions", "provision", "login"] as const;
  const given = provisioning.filter((key) => definition?.[key] !== undefined);
  const personas = Object.entries(definition?.personas ?? {});
  if (given.length === 0 && personas.length === 0) {
    problems.push("give `permissions`, `provision` and `login`, or `personas`");
  }
  if (given.length > 0) {
    const { permissions } = definition;
    if (!Array.isArray(permissions) && typeof permissions !== "function") {
      problems.push("`permissions` must be a list or a function");
    }
    if (typeof definition.provision !== "function") problems.push("`provision` must be a function");
    if (typeof definition.login !== "function") problems.push("`login` must be a function");
  }
  for (const [name, persona] of personas) {
    const elsewhere = typeof persona === "object" && persona !== null && "auth" in persona;
    const strategy = elsewhere ? persona.auth : persona;
    if (
      typeof strategy?.headers !== "function" ||
      (elsewhere && typeof persona.platform !== "string")
    ) {
      problems.push(
        `\`personas.${name}\` must be an auth strategy, e.g. auth.login(…), or { platform, auth } for an account of another platform`,
      );
    }
  }
  if (problems.length > 0) throw new TypeError(`defineAccess: ${problems.join("; ")}.`);
  return Object.freeze({ ...definition });
}

/** Sorted and without duplicates, so `[b, a]` and `[a, b, a]` share one user. */
export function permissionSet(permissions: readonly string[]): readonly string[] {
  return [...new Set(permissions)].sort();
}
