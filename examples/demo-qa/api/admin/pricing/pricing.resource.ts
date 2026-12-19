import { defineResource, self } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";

/** A pricing profile: retail, wholesale… */
export const PricingProfile = zod.object({
  id: zod.number(),
  name: zod.string(),
  createdAt: zod.string(),
});

export const pricingProfiles = defineResource({
  platform: "admin",
  path: "/pricing-profiles",
  list: { response: PricingProfile, permission: "pricing_profiles.view" },
  retrieve: { response: PricingProfile, permission: "pricing_profiles.view" },
  create: {
    body: zod.object({ name: zod.string().min(1).max(80) }),
    permission: "pricing_profiles.add",
  },
  delete: { permission: "pricing_profiles.delete" },
  // A run-unique name marks a profile as made by a test, so `existing()` never picks one that
  // its test is about to delete. The API does not require unique names, so this is a sample,
  // not `zod.string({ unique: true })`, which would add "rejects duplicate name".
  sample: ({ unique }) => ({ name: unique("profile") }),
});

/** A product's price in one profile. */
export const PricingDetail = zod.object({
  id: zod.number(),
  profileId: zod.number(),
  productId: zod.number(),
  productName: zod.string(),
  price: zod.number(),
});

/**
 * The page behind a profile: its price for every product. The API keeps a row for every
 * product, so there is no create and no delete, and every operation needs a profile first.
 */
export const pricingDetails = defineResource({
  platform: "admin",
  path: "/pricing-profiles/:profileId/details",
  dependsOn: {
    // The profile in the path, for every operation: one the API has, or a new one if none.
    profileId: pricingProfiles.existing({ orCreate: true }),
    // The row to work on: one of that profile's rows, picked at random.
    id: self.existing(),
  },
  list: { response: PricingDetail, permission: "pricing_profiles.view" },
  retrieve: { response: PricingDetail, permission: "pricing_profiles.view" },
  update: {
    body: zod.object({ price: zod.number().min(0) }),
    permission: "pricing_profiles.change",
    // Changing prices: on a profile of its own, made for the test and deleted after it, so
    // no one's real prices change.
    dependsOn: { profileId: pricingProfiles },
  },
});
