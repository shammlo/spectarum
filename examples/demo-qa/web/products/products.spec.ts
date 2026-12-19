import { register } from "@spectarum/playwright";
import { formSuite } from "@spectarum/playwright/forms";
import { products } from "../../api/admin/products/products.resource.ts";
import { signIn } from "../sign-in.ts";
import { productEditForm, productForm } from "./products.form.ts";

// Every case of each form, one test per case. The browser is signed in through the API, values
// come from payloads built through the API, and what a form creates is deleted after its case.
register([
  formSuite(productForm, {
    signIn,
    tags: ["forms"],
    a11y: true,
    cases: [
      {
        title: "rejects a SKU another product has",
        async run(form, { create, api }) {
          const taken = await create(products);
          // `api` is typed by the registered resources: `api.products` needs no check.
          const { body } = await api.products.retrieve(taken.id);
          await form.fill({ sku: body.sku });
          await form.submit();
          await form.expectRejected("sku");
        },
      },
    ],
  }),
  formSuite(productEditForm, {
    signIn,
    tags: ["forms"],
    a11y: true,
    skip: {
      "rejects missing categoryId": "a product always has a category; the page cannot clear it",
    },
  }),
]);
