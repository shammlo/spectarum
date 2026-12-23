import { detailSuite, tableSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import {
  categoriesTable,
  categoryDetail,
} from "@spectarum-examples/demo-mobile-rn/screens/categories.ts";
import { app } from "./app.ts";

const link = "spectarum-demo://app";

// The React Native demo's specs. Here a row shows its Delete once it is swiped to the left.
register([
  tableSuite(categoriesTable, {
    app,
    link,
    detail: categoryDetail,
    reveal: "swipe-left",
    a11y: true,
  }),
  detailSuite(categoryDetail, { app, link }),
]);
