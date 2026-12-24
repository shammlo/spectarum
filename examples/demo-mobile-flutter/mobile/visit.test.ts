import { formSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { visitForm } from "@spectarum-examples/demo-mobile-rn/forms/visit.form.ts";
import { expectBooked } from "@spectarum-examples/demo-mobile-rn/forms/visit-booked.ts";
import { app } from "./app.ts";

register([
  formSuite(visitForm, {
    app,
    a11y: true,
    afterAccepted: expectBooked,
    cases: [
      {
        title: "books an afternoon, with a reminder just after midnight",
        async run(form) {
          await form.fill({
            time: "15:05",
            reminder: "2027-02-28T00:30",
            topics: ["Press", "Sales"],
            newsletter: true,
          });
          await form.submit();
          await form.expectAccepted();
          await expectBooked(form);
        },
      },
    ],
  }),
]);
