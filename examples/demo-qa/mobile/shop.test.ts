import { detailSuite, tableSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { app, link } from "./app.ts";
import { productScreen, shop } from "./shop.pages.ts";

// What the staff put on sale, as a customer finds it in the app. Nobody has to sign in to look.
register([
  tableSuite(shop, { app, detail: productScreen, a11y: true }),
  detailSuite(productScreen, { app, link }),
]);
