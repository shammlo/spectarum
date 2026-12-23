import { type Context, Hono, type MiddlewareHandler } from "hono";
import type { AppEnv } from "./context.ts";
import { ApiError, forbidden, unauthorized, validationError } from "./errors.ts";
import { readImage, saveImage } from "./resources/media.ts";
import { checkProfile } from "./resources/staff.ts";
import type { Store } from "./store.ts";
import { validateObject } from "./validate.ts";

/** Wrong passwords in a row before an email is locked, and for how long. */
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_SECONDS = 30;
const RESET_TOKEN_MS = 60 * 60 * 1000;

/** Refuses a sign-in while `key` is locked after too many wrong passwords: even the right one waits. */
export function checkLock(store: Store, key: string): void {
  const { lockedUntil = 0 } = store.loginFailures.get(key) ?? {};
  if (lockedUntil > store.clock()) throw tooManyAttempts(lockedUntil - store.clock());
}

/** Counts a wrong password, and gives the error to answer: a 401, or the lock's 429. */
export function failedLogin(store: Store, key: string): ApiError {
  const count = (store.loginFailures.get(key)?.count ?? 0) + 1;
  if (count >= MAX_FAILED_LOGINS) {
    const lockedUntil = store.clock() + LOCKOUT_SECONDS * 1000;
    store.loginFailures.set(key, { count: 0, lockedUntil });
    return tooManyAttempts(LOCKOUT_SECONDS * 1000);
  }
  store.loginFailures.set(key, { count, lockedUntil: 0 });
  return unauthorized("Invalid email or password.", "invalid_credentials");
}

/** 429 with `Retry-After`, in whole seconds, as the header has it. */
function tooManyAttempts(waitMs: number): ApiError {
  const seconds = Math.max(1, Math.ceil(waitMs / 1000));
  return new ApiError(
    429,
    `Too many failed sign-in attempts. Try again in ${seconds} seconds.`,
    "throttled",
    undefined,
    { "retry-after": String(seconds) },
  );
}

export const auth = new Hono<AppEnv>()
  .post("/login", async (c) => {
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      email: { type: "string", required: true },
      password: { type: "string", required: true },
    });
    if (errors.length > 0) throw validationError(errors);

    const store = c.var.store;
    const email = String(value.email).toLowerCase();
    checkLock(store, email);
    const user = [...store.users.values()].find(
      (candidate) => candidate.email === value.email && candidate.password === value.password,
    );
    if (!user) throw failedLogin(store, email);
    store.loginFailures.delete(email);
    if (user.status === "suspended") {
      throw new ApiError(403, "This account is suspended.", "account_suspended");
    }

    const token = crypto.randomUUID().replaceAll("-", "");
    const ttl = c.var.options.tokenTtlSeconds;
    store.sessions.set(token, { userId: user.id, expiresAt: c.var.options.now() + ttl * 1000 });
    return c.json({ access_token: token, token_type: "Bearer", expires_in: ttl });
  })
  // Forgot password: emails a link (to the demo outbox) when the account exists, and says the
  // same either way, so nobody learns which emails have accounts.
  .post("/password-reset", async (c) => {
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      email: { type: "string", required: true, maxLength: 254 },
    });
    if (errors.length > 0) throw validationError(errors);
    const store = c.var.store;
    const email = String(value.email).toLowerCase();
    const user = [...store.users.values()].find((one) => one.email.toLowerCase() === email);
    if (user) {
      const token = crypto.randomUUID().replaceAll("-", "");
      store.resetTokens.set(token, { userId: user.id, expiresAt: store.clock() + RESET_TOKEN_MS });
      const link = `/app/reset-password?token=${token}`;
      store.sendEmail({
        to: user.email,
        subject: "Reset your Spectarum Store password",
        text: `Hi ${user.name},\n\nSomeone asked to reset your password. Open the link to choose a new one. It works once, for an hour.\n\nIf it was not you, ignore this email.`,
        link,
      });
    }
    return c.json(
      { detail: "If an account exists for that email, we sent a link to reset its password." },
      202,
    );
  })
  // The link's token and a new password: once, within the hour. Signs out every session.
  .post("/password-reset/confirm", async (c) => {
    const store = c.var.store;
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      token: { type: "string", required: true },
      password: { type: "string", required: true, minLength: 8 },
    });
    const found = typeof value.token === "string" ? store.resetTokens.get(value.token) : undefined;
    if (typeof value.token === "string" && (!found || found.expiresAt <= store.clock())) {
      errors.push({
        path: ["token"],
        code: "invalid",
        message: "This link is invalid or has expired. Ask for a new one.",
      });
    }
    if (errors.length > 0) throw validationError(errors);
    const user = found ? store.users.get(found.userId) : undefined;
    if (!user) throw new ApiError(404, "Not found.", "not_found");
    user.password = value.password as string;
    user.updated_at = store.timestamp();
    store.resetTokens.delete(value.token as string);
    store.endSessions(user.id);
    store.loginFailures.delete(user.email.toLowerCase());
    return c.body(null, 204);
  })
  .get("/me", requireAuth(), (c) => {
    const { password: _password, ...user } = c.var.user;
    const store = c.var.store;
    return c.json({
      data: {
        ...user,
        role: store.roles.get(user.role_id)?.name.toLowerCase() ?? null,
        permissions: store.permissionsOf(c.var.user),
      },
    });
  })
  // The signed-in user's own profile: no permission needed, unlike `/staff/:id`.
  .patch("/me", requireAuth(), async (c) => {
    const store = c.var.store;
    const user = c.var.user;
    const { value, errors } = validateObject(
      await readJson(c.req.raw),
      {
        name: { type: "string", required: true, maxLength: 100 },
        email: { type: "string", required: true, maxLength: 254 },
      },
      { partial: true },
    );
    errors.push(...checkProfile(store, value, user));
    if (errors.length > 0) throw validationError(errors);
    Object.assign(user, value, { updated_at: store.timestamp() });
    const { password: _password, ...rest } = user;
    return c.json({ data: rest });
  })
  // Needs the current password; signs out every other session, keeps this one.
  .post("/me/password", requireAuth(), async (c) => {
    const store = c.var.store;
    const user = c.var.user;
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      current_password: { type: "string", required: true },
      password: { type: "string", required: true, minLength: 8 },
    });
    if (typeof value.current_password === "string" && value.current_password !== user.password) {
      errors.push({
        path: ["current_password"],
        code: "invalid",
        message: "Your current password is not correct.",
      });
    }
    if (errors.length > 0) throw validationError(errors);
    user.password = value.password as string;
    user.updated_at = store.timestamp();
    store.endSessions(user.id, c.req.header("authorization")?.split(" ")[1]);
    return c.body(null, 204);
  })
  .post("/me/avatar", requireAuth(), async (c) => {
    const store = c.var.store;
    const user = c.var.user;
    const file = await readImage(c, "avatar");
    user.avatar_url = await saveImage(store, "avatars", user.id, file);
    user.updated_at = store.timestamp();
    const { password: _password, ...rest } = user;
    return c.json({ data: rest });
  });

/** The request's bearer token. */
export function bearer(c: Context<AppEnv>): string {
  const header = c.req.header("authorization");
  if (!header) {
    throw unauthorized("Authentication credentials were not provided.", "not_authenticated");
  }
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    throw unauthorized("Invalid token.", "token_invalid");
  }
  return token;
}

/** Bearer-token authentication with distinct 401 codes for missing, invalid and expired tokens. */
export function requireAuth(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = bearer(c);
    const session = c.var.store.sessions.get(token);
    if (!session) throw unauthorized("Invalid token.", "token_invalid");
    if (session.expiresAt <= c.var.options.now()) {
      c.var.store.sessions.delete(token);
      throw unauthorized("Token has expired.", "token_expired");
    }
    const user = c.var.store.users.get(session.userId);
    if (!user) throw unauthorized("Invalid token.", "token_invalid");
    c.set("user", user);
    await next();
  };
}

/**
 * Django-style model permissions: GET needs `<collection>.view`, POST `.add`, PUT and PATCH
 * `.change`, DELETE `.delete`. POST to an action (`/:id/publish`) needs `.change`, unless
 * `actions` names what it needs instead: `{ "change-password": ["staff.change_password"] }`.
 * A POST to a collection's own action (`/export`) needs `.add`, unless `actions` names it too.
 * `extra` adds permissions per method, e.g. creating a product also needs `categories.view`.
 */
export function requirePermissions(
  collection: string,
  extra: Partial<Record<string, readonly string[]>> = {},
  actions: Readonly<Record<string, readonly string[]>> = {},
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const method = c.req.method;
    const actionName = method === "POST" ? /\/\d+\/([a-z-]+)\/?$/.exec(c.req.path)?.[1] : undefined;
    const isAction = actionName !== undefined;
    // A collection's own action (`POST /products/export`) counts only when `actions` names it.
    const collectionAction =
      method === "POST" ? /\/([a-z-]+)\/?$/.exec(c.req.path)?.[1] : undefined;
    const own =
      actionName !== undefined
        ? actions[actionName]
        : collectionAction !== undefined && Object.hasOwn(actions, collectionAction)
          ? actions[collectionAction]
          : undefined;
    if (own) {
      const held = new Set(c.var.store.permissionsOf(c.var.user));
      if (!own.every((permission) => held.has(permission))) throw forbidden();
      await next();
      return;
    }
    const action =
      method === "GET" || method === "HEAD"
        ? "view"
        : method === "POST" && !isAction
          ? "add"
          : method === "DELETE"
            ? "delete"
            : "change";
    const needed = [`${collection}.${action}`, ...(isAction ? [] : (extra[method] ?? []))];
    const held = new Set(c.var.store.permissionsOf(c.var.user));
    if (!needed.every((permission) => held.has(permission))) throw forbidden();
    await next();
  };
}

/** Parses a JSON body; malformed JSON becomes a 400 like most frameworks. */
export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, "JSON parse error: the request body is not valid JSON.", "parse_error");
  }
}
