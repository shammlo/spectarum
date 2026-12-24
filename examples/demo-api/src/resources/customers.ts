import { conflict, type FieldError } from "../errors.ts";
import type { Customer } from "../store.ts";
import { crudRoutes } from "./crud.ts";

export const CUSTOMER_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Customers: who orders are for. Searched by the order form as you type. */
export const customers = crudRoutes<Customer>({
  name: "customer",
  sequence: "customers",
  table: (store) => store.customers,
  spec: {
    name: { type: "string", required: true, maxLength: 100 },
    email: {
      type: "string",
      required: true,
      maxLength: 254,
      pattern: { regex: CUSTOMER_EMAIL, message: "Enter a valid email address." },
    },
    phone: { type: "string", nullable: true, maxLength: 30 },
    city: { type: "string", nullable: true, maxLength: 100 },
  },
  list: {
    search: ["name", "email", "city"],
    ordering: ["id", "name", "created_at"],
    filters: {},
    defaultOrdering: "name",
  },
  check(store, input, existing) {
    const errors: FieldError[] = [];
    if (typeof input.email === "string") {
      const email = input.email.toLowerCase();
      const taken = [...store.customers.values()].some(
        (other) => other.id !== existing?.id && other.email.toLowerCase() === email,
      );
      if (taken) {
        errors.push({
          path: ["email"],
          code: "unique",
          message: "customer with this email already exists.",
        });
      }
    }
    return errors;
  },
  beforeDelete(store, customer) {
    const ordered = [...store.orders.values()].some((order) => order.customer_id === customer.id);
    if (ordered) throw conflict("Cannot delete a customer who has orders.", "protected");
  },
});
