import { crudSuite } from "@spectarum/core";
import { pin } from "./saved-views.actions.ts";
import { savedViews } from "./saved-views.resource.ts";

export default crudSuite(savedViews, {
  title: "Saved views",
  actions: [pin],
  // One user's views are nobody else's: a second user, with the same permissions, tries them all.
  ownership: true,
  // `pinned` is set by the action, `id` and `createdAt` by the API: never by a request's body.
  protectedFields: true,
});
