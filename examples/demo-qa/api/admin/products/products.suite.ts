import { crudSuite } from "@spectarum/core";
import { archive, publish } from "./products.actions.ts";
import { products } from "./products.resource.ts";

// Every operation products has, its actions, and who may do what. What is true of products
// (bodies, permissions, invalid cases, list features) is in the resource, and how to test an
// action is in its definition.
export default crudSuite(products, {
  title: "Products",
  actions: [publish, archive],
  unauthenticated: true,
  permissions: { operations: ["create", "delete", "publish"] },
});
