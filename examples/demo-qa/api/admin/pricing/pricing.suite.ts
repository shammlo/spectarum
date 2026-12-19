import { crudSuite, suite } from "@spectarum/core";
import { pricingDetails, pricingProfiles } from "./pricing.resource.ts";

export default suite("Pricing", [
  crudSuite(pricingProfiles, { title: "profiles", permissions: true }),
  // Each test reads a profile's rows; update works on a profile it made (see the resource).
  crudSuite(pricingDetails, { title: "details", unauthenticated: true, permissions: true }),
]);
