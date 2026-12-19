import type { Resource } from "../resources/resource.js";
import type { PlatformsConfig, SpectarumConfig } from "./config.js";

/**
 * Augment this interface once, in your config file, to make your platform names
 * known to every Spectarum API in the project:
 *
 * @example
 * const config = defineConfig({ platforms: { admin: {...}, partner: {...} } });
 * export default config;
 *
 * declare module "@spectarum/core" {
 *   interface Register {
 *     config: typeof config;
 *     resources: typeof resources; // optional: types the runner fixtures (`api.products`)
 *   }
 * }
 *
 * // Elsewhere: `platform: "admin"` autocompletes, `platform: "admn"` is a type error.
 */
// biome-ignore lint/suspicious/noEmptyInterface: augmented by users via declaration merging.
export interface Register {}

/** The user's config type, or a permissive default when `Register` is not augmented. */
export type RegisteredConfig = Register extends { config: infer TConfig extends SpectarumConfig }
  ? TConfig
  : SpectarumConfig<PlatformsConfig>;

/** Platform names from the registered config (`string` when not registered). */
export type PlatformName = keyof RegisteredConfig["platforms"] & string;

/**
 * Permission names, when `Register` has `permissions` (a union of strings): an operation's
 * `permission` and `as([...])` then autocomplete them, and a misspelt one is a type error.
 * `string` when not registered.
 *
 * @example
 * export const PERMISSIONS = ["staff.view", "staff.add", …] as const;
 * declare module "@spectarum/core" {
 *   interface Register { permissions: (typeof PERMISSIONS)[number] }
 * }
 */
export type PermissionName = Register extends { permissions: infer TName extends string }
  ? TName
  : string;

/** The resources a runner adapter's `api` fixture is typed with (any resource when not registered). */
export type RegisteredResources = Register extends {
  resources: infer TResources extends Readonly<Record<string, Resource>>;
}
  ? TResources
  : Readonly<Record<string, Resource>>;
