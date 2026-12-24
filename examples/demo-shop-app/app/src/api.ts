import app from "../app.json";

/**
 * The store's API for its customers, as the Android emulator reaches the machine it runs on
 * (10.0.2.2). Set EXPO_PUBLIC_API_URL when building to point elsewhere.
 */
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://10.0.2.2:4010";

/** Which app is calling, and its version: the API turns away one too old for it. */
const USER_AGENT = `SpectarumStore-App/${app.expo.version}`;

export interface Product {
  readonly id: number;
  readonly name: string;
  readonly description: string | null;
  readonly price: number;
  readonly category: string;
  readonly in_stock: boolean;
}

export interface Order {
  readonly id: number;
  readonly status: string;
  readonly total: number;
  readonly items: readonly {
    readonly product_id: number;
    readonly product_name: string;
    readonly quantity: number;
    readonly unit_price: number;
  }[];
  readonly created_at: string;
}

/** What the API refused: a problem for the whole request, or one per field. */
export class Refused extends Error {
  readonly fields: Readonly<Record<string, string>>;
  constructor(message: string, fields: Readonly<Record<string, string>> = {}) {
    super(message);
    this.fields = fields;
  }
}

/** The signed-in customer's token: gone when the app is closed. */
let token: string | undefined;

/** Calls the customers' API: a record out of its `data`, or a `Refused` that says why not. */
async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/customer/v1${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "user-agent": USER_AGENT,
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new Refused("The store cannot be reached. Check your connection.");
  }
  const text = await response.text();
  const json = text === "" ? {} : JSON.parse(text);
  if (response.ok) return (json.data ?? json) as T;
  if (typeof json.detail === "string") throw new Refused(json.detail);
  throw new Refused("Check what is marked below.", fieldErrors(json));
}

/**
 * `{ shipping_address: { city: ["…"] } }` → `{ city: "…" }`: the first message of each field. A list
 * of records has an entry for each, empty for one that is fine: `{ items: [{}, { product_id: ["…"] }] }`.
 */
function fieldErrors(json: unknown, name = ""): Record<string, string> {
  if (Array.isArray(json)) {
    const [first] = json;
    if (typeof first === "string") return { [name]: first };
    return Object.assign({}, ...json.map((entry) => fieldErrors(entry, name)));
  }
  if (typeof json !== "object" || json === null) return {};
  return Object.assign({}, ...Object.entries(json).map(([key, value]) => fieldErrors(value, key)));
}

export const products = (search: string) =>
  call<readonly Product[]>("GET", `/products?search=${encodeURIComponent(search)}`);
export const product = (id: number) => call<Product>("GET", `/products/${id}`);

export const orders = (status: string) =>
  call<readonly Order[]>("GET", `/orders?ordering=-id${status === "" ? "" : `&status=${status}`}`);
export const order = (id: number) => call<Order>("GET", `/orders/${id}`);
export const placeOrder = (body: {
  readonly items: readonly { readonly product_id: number; readonly quantity: number }[];
  readonly shipping_address: Readonly<Record<string, string>>;
}) => call<Order>("POST", "/orders", body);

/** Signs in, and gives the customer's name. */
export async function signIn(email: string, password: string): Promise<string> {
  const login = await call<{ access_token: string }>("POST", "/auth/login", { email, password });
  token = login.access_token;
  return (await call<{ name: string }>("GET", "/me")).name;
}

export async function signUp(name: string, email: string, password: string): Promise<string> {
  await call("POST", "/auth/sign-up", { name, email, password });
  return signIn(email, password);
}

export function signOut(): void {
  token = undefined;
}

export const money = (amount: number) => `$${amount.toFixed(2)}`;
