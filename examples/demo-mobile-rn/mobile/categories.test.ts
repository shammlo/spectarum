import { detailSuite, tableSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { categoriesTable, categoryDetail } from "../screens/categories.ts";
import { app } from "./app.ts";

const link = "spectarum-demo://app";

register([
  tableSuite(categoriesTable, { app, link, detail: categoryDetail, a11y: true }),
  detailSuite(categoryDetail, { app, link }),
]);
