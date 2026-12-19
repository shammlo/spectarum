import { crudSuite } from "@spectarum/core";
import { uploadImage } from "./categories.actions.ts";
import { categories } from "./categories.resource.ts";

export default crudSuite(categories, {
  title: "Categories",
  actions: [uploadImage],
  tags: ["smoke"],
});
