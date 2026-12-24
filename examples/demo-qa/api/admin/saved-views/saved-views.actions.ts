import { defineAction } from "@spectarum/core";
import { SavedView, savedViews } from "./saved-views.resource.ts";

/** Pins a view to the top of its owner's list. */
export const pin = defineAction(savedViews, "pin", {
  endpoint: "POST /:id/pin",
  response: SavedView,
  tests: {
    "pins the view": async ({ send, client, assert, record: view }) => {
      await send({}, { expect: 200 });
      const stored = await client(savedViews).retrieve(view.id, { expect: 200 });
      assert.equal(stored.body.pinned, true);
    },
  },
});
