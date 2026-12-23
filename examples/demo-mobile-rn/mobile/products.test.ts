import { tableSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { productsTable } from "../screens/products.ts";
import { app } from "./app.ts";

register([
  tableSuite(productsTable, {
    app,
    link: "spectarum-demo://app",
    reveal: "long-press",
    a11y: true,
  }),
]);
