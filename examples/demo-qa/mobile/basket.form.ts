import { formSpec, select, text } from "@spectarum/ui";

/** The basket's form: where to send the order. */
export const checkoutForm = formSpec({
  name: "checkout form",
  fields: {
    line1: text({ label: "Street address", value: "12 Market Street" }).required(),
    city: text({ value: "Berlin" }).required(),
    postalCode: text({ label: "Postal code", value: "10115" })
      .required()
      .pattern(/^\d{5}$/),
    country: select({ value: "Germany" }).options(["Germany", "Iraq", "United States"]).required(),
  },
  submit: { name: "Place order" },
  success: { text: /^Order #\d+ placed$/ },
});
