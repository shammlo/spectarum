import { DEMO_CUSTOMERS, DEMO_USERS } from "./credentials.ts";

export { DEMO_CUSTOMERS, DEMO_PARTNER_KEY, DEMO_USERS } from "./credentials.ts";

/**
 * Every permission, Django style: `<collection>.<view|add|change|delete>`, plus staff actions
 * that each have their own: changing a password, assigning a role and changing a status.
 */
export const PERMISSIONS: readonly string[] = [
  ...["categories", "products", "orders", "customers", "roles", "users", "staff"].flatMap(
    (collection) => ["view", "add", "change", "delete"].map((action) => `${collection}.${action}`),
  ),
  "staff.change_password",
  "staff.assign_role",
  "staff.change_status",
  "price_list.view",
  "price_list.change",
  ...["view", "add", "change", "delete"].map((action) => `pricing_profiles.${action}`),
  "activity.view",
];

export const STAFF_STATUSES = ["active", "suspended"] as const;
export type StaffStatus = (typeof STAFF_STATUSES)[number];

export interface Role {
  id: number;
  name: string;
  permissions: string[];
  created_at: string;
  updated_at: string;
}

/** A user who signs in; `/users` and `/staff` are two views of the same people. */
export interface User {
  id: number;
  email: string;
  password: string;
  name: string;
  role_id: number;
  /** A suspended user cannot sign in. */
  status: StaffStatus;
  /** Served from `/media/avatars/...` once uploaded. */
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: number;
  name: string;
  description: string | null;
  image_url: string | null;
  created_at: string;
  updated_at: string;
}

export const PRODUCT_STATUSES = ["draft", "published", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const PRODUCT_TAGS = ["new", "sale", "bestseller", "eco", "limited", "gift"] as const;
export const SALES_CHANNELS = ["web", "store", "marketplace"] as const;

export interface Product {
  id: number;
  name: string;
  sku: string;
  price: number;
  stock: number;
  status: ProductStatus;
  category_id: number;
  /** Markdown. */
  description: string | null;
  tags: string[];
  /** Where it is sold: `SALES_CHANNELS`. */
  channels: string[];
  /** 0 to 90. */
  discount_percent: number;
  /** Below this stock the dashboard warns. */
  reorder_level: number | null;
  /** `YYYY-MM-DD`: on sale from that day. */
  available_from: string | null;
  created_at: string;
  updated_at: string;
}

/** A buyer: an order may name one. */
export interface Customer {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  city: string | null;
  created_at: string;
  updated_at: string;
}

/** One change someone made through the API: the activity log. */
export interface Activity {
  id: number;
  actor_id: number;
  actor_name: string;
  /** `created`, `updated`, `deleted`, or an action's name: `publish`, `restore`. */
  action: string;
  /** The collection: `products`, `orders`, `staff`. */
  resource: string;
  object_id: number | null;
  /** The record's name or email, when the response had one. */
  object_name: string | null;
  created_at: string;
}

/** A section's filters under a name, private to the user who saved them. */
export interface SavedView {
  id: number;
  owner_id: number;
  name: string;
  section: "products" | "orders" | "customers";
  /** The section's query string: `status=draft&ordering=-price`. */
  query: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

/** A background job, such as a CSV export: pending at first, done a moment later. */
export interface Job {
  id: number;
  kind: "products_export";
  owner_id: number;
  created_at: string;
  /** When it is done, in ms since the epoch. */
  readyAt: number;
  /** The file it makes. */
  file: { name: string; type: string; body: string };
}

/** An email the API "sent": kept in the demo outbox instead. */
export interface Email {
  id: number;
  to: string;
  subject: string;
  text: string;
  /** The link the email asks the reader to open. */
  link: string | null;
  sent_at: string;
}

/** A product's row in the price list: made with the product, gone with it. */
export interface PriceRow {
  id: number;
  product_id: number;
  price: number;
  updated_at: string;
}

/** A pricing profile (retail, wholesale): a price for every product of its own. */
export interface PricingProfile {
  id: number;
  name: string;
  created_at: string;
  updated_at: string;
}

/** A product's price in one profile: made with the profile or the product, gone with either. */
export interface PricingDetail {
  id: number;
  profile_id: number;
  product_id: number;
  price: number;
  updated_at: string;
}

export const ORDER_STATUSES = ["pending", "paid", "cancelled", "refunded"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface OrderItem {
  product_id: number;
  quantity: number;
  unit_price: number;
}

/** Where an order goes: the demo's nested object, with errors reported per field. */
export interface Address {
  line1: string;
  city: string;
  postal_code: string;
  country: string;
}

export interface Order {
  id: number;
  customer_id: number | null;
  items: OrderItem[];
  shipping_address: Address | null;
  status: OrderStatus;
  total: number;
  /** By the staff, or by the customer: in the shop's app, or anywhere else. */
  placed_from: "staff" | "app" | "web";
  /** The member of staff who made it; null for a customer's own. */
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

/** A note on an order: the demo's nested resource, `/orders/:orderId/notes`. */
export interface OrderNote {
  id: number;
  order_id: number;
  text: string;
  created_at: string;
  updated_at: string;
}

export interface Session {
  userId: number;
  expiresAt: number;
}

/** A customer signed in to the shop's own API. */
export interface CustomerSession {
  customerId: number;
  expiresAt: number;
}

/** An uploaded file, kept in memory and served at its path under `/media`. */
export interface Media {
  type: string;
  bytes: Uint8Array;
}

/** In-memory database. One instance per app; `reset()` restores the seed data. */
export class Store {
  users = new Map<number, User>();
  roles = new Map<number, Role>();
  categories = new Map<number, Category>();
  products = new Map<number, Product>();
  /** Deleted products, until restored or deleted for good: out of every list but the trash. */
  trashedProducts = new Map<number, Product>();
  customers = new Map<number, Customer>();
  /** Passwords of the customers who signed up, by id: apart, so no answer holds one. */
  customerPasswords = new Map<number, string>();
  customerSessions = new Map<string, CustomerSession>();
  orders = new Map<number, Order>();
  orderNotes = new Map<number, OrderNote>();
  /** Price-list rows by product id. */
  priceRows = new Map<number, PriceRow>();
  pricingProfiles = new Map<number, PricingProfile>();
  /** Pricing details by `<profile id>:<product id>`. */
  pricingDetails = new Map<string, PricingDetail>();
  sessions = new Map<string, Session>();
  /** Uploaded images by their path, e.g. `/media/avatars/1/me.png`. */
  media = new Map<string, Media>();
  activity = new Map<number, Activity>();
  jobs = new Map<number, Job>();
  savedViews = new Map<number, SavedView>();
  /** The demo outbox: every email the API sent. */
  outbox = new Map<number, Email>();
  /** Password-reset tokens, each good once, for an hour. */
  resetTokens = new Map<string, { userId: number; expiresAt: number }>();
  /** Failed sign-ins by email: five in a row lock the email for a while. */
  loginFailures = new Map<string, { count: number; lockedUntil: number }>();
  private sequences = new Map<string, number>();

  constructor(private readonly now: () => number) {
    this.reset();
  }

  nextId(table: string): number {
    const next = (this.sequences.get(table) ?? 0) + 1;
    this.sequences.set(table, next);
    return next;
  }

  timestamp(): string {
    return new Date(this.now()).toISOString();
  }

  /** The clock, in ms: the app's `now` option, so tests can move it. */
  clock(): number {
    return this.now();
  }

  /** Keeps an email in the outbox, as if it were sent. */
  sendEmail(email: Omit<Email, "id" | "sent_at">): Email {
    const sent: Email = { id: this.nextId("emails"), ...email, sent_at: this.timestamp() };
    this.outbox.set(sent.id, sent);
    return sent;
  }

  reset(): void {
    for (const table of [
      this.users,
      this.roles,
      this.categories,
      this.products,
      this.trashedProducts,
      this.customers,
      this.customerPasswords,
      this.customerSessions,
      this.orders,
      this.orderNotes,
      this.priceRows,
      this.pricingProfiles,
      this.pricingDetails,
      this.sessions,
      this.media,
      this.activity,
      this.jobs,
      this.savedViews,
      this.outbox,
      this.resetTokens,
      this.loginFailures,
    ]) {
      table.clear();
    }
    this.sequences.clear();
    this.seed();
  }

  private seed(): void {
    const at = this.timestamp();
    const admin = this.addRole("Admin", [...PERMISSIONS]);
    const viewer = this.addRole(
      "Viewer",
      PERMISSIONS.filter((permission) => permission.endsWith(".view")),
    );
    this.addUser({ ...DEMO_USERS.admin, name: "Ada Admin", role_id: admin.id });
    this.addUser({ ...DEMO_USERS.viewer, name: "Victor Viewer", role_id: viewer.id });

    const [lighting, furniture, kitchen] = ["Lighting", "Furniture", "Kitchen"].map((name) => {
      const category: Category = {
        id: this.nextId("categories"),
        name,
        description: `${name} products`,
        image_url: null,
        created_at: at,
        updated_at: at,
      };
      this.categories.set(category.id, category);
      return category;
    }) as [Category, Category, Category];

    const seedProducts: [string, string, number, number, ProductStatus, Category, string[]][] = [
      ["Desk Lamp", "LAMP-001", 39.9, 25, "published", lighting, ["bestseller"]],
      ["Floor Lamp", "LAMP-002", 89, 10, "published", lighting, []],
      ["Pendant Light", "LAMP-003", 120, 0, "draft", lighting, ["new"]],
      ["Oak Chair", "CHAIR-001", 149, 12, "published", furniture, ["eco"]],
      ["Standing Desk", "DESK-001", 499, 4, "published", furniture, ["sale", "bestseller"]],
      ["Chef Knife", "KNIFE-001", 59.5, 30, "archived", kitchen, []],
    ];
    for (const [name, sku, price, stock, status, category, tags] of seedProducts) {
      const product: Product = {
        id: this.nextId("products"),
        name,
        sku,
        price,
        stock,
        status,
        category_id: category.id,
        description: null,
        tags,
        channels: ["web"],
        discount_percent: tags.includes("sale") ? 15 : 0,
        reorder_level: 5,
        available_from: null,
        created_at: at,
        updated_at: at,
      };
      this.products.set(product.id, product);
    }

    const seedCustomers: [string, string, string | null][] = [
      ["Lena Fischer", "lena@example.com", "Berlin"],
      ["Omar Haddad", "omar@example.com", "Erbil"],
      ["Grace Kim", "grace@example.com", "Austin"],
      ["Mateo Rossi", "mateo@example.com", null],
    ];
    for (const [name, email, city] of seedCustomers) {
      const customer: Customer = {
        id: this.nextId("customers"),
        name,
        email,
        phone: null,
        city,
        created_at: at,
        updated_at: at,
      };
      this.customers.set(customer.id, customer);
    }
    for (const { email, password } of Object.values(DEMO_CUSTOMERS)) {
      const customer = [...this.customers.values()].find((one) => one.email === email);
      if (customer) this.customerPasswords.set(customer.id, password);
    }

    // Orders over the last few days, so a date range has something to narrow.
    const day = 24 * 60 * 60 * 1000;
    const seedOrders: [number, number | null, OrderItem[], OrderStatus][] = [
      [0, 1, [{ product_id: 1, quantity: 2, unit_price: 39.9 }], "paid"],
      [3, 2, [{ product_id: 4, quantity: 1, unit_price: 149 }], "pending"],
      [9, 3, [{ product_id: 2, quantity: 1, unit_price: 89 }], "cancelled"],
      [20, null, [{ product_id: 1, quantity: 1, unit_price: 39.9 }], "pending"],
    ];
    for (const [daysAgo, customerId, items, status] of seedOrders) {
      const when = new Date(this.now() - daysAgo * day).toISOString();
      const order: Order = {
        id: this.nextId("orders"),
        customer_id: customerId,
        items,
        shipping_address: null,
        status,
        total: Math.round(items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0) * 100) / 100,
        placed_from: customerId === null ? "staff" : "web",
        created_by: customerId === null ? 1 : null,
        created_at: when,
        updated_at: when,
      };
      this.orders.set(order.id, order);
    }

    for (const name of ["Retail", "Wholesale"]) {
      const profile: PricingProfile = {
        id: this.nextId("pricing_profiles"),
        name,
        created_at: at,
        updated_at: at,
      };
      this.pricingProfiles.set(profile.id, profile);
    }
  }

  /** The permissions a user holds through its role. */
  permissionsOf(user: User): readonly string[] {
    return this.roles.get(user.role_id)?.permissions ?? [];
  }

  private addRole(name: string, permissions: string[]): Role {
    const at = this.timestamp();
    const role: Role = {
      id: this.nextId("roles"),
      name,
      permissions,
      created_at: at,
      updated_at: at,
    };
    this.roles.set(role.id, role);
    return role;
  }

  private addUser(user: Pick<User, "email" | "password" | "name" | "role_id">): void {
    const id = this.nextId("users");
    const at = this.timestamp();
    this.users.set(id, {
      id,
      ...user,
      status: "active",
      avatar_url: null,
      created_at: at,
      updated_at: at,
    });
  }

  /** Signs a user out everywhere (but `keep`), after a password change or a suspension. */
  endSessions(userId: number, keep?: string): void {
    for (const [token, session] of this.sessions) {
      if (session.userId === userId && token !== keep) this.sessions.delete(token);
    }
  }
}
