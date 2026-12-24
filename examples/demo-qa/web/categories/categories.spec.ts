import { register } from "@spectarum/playwright";
import { formSuite } from "@spectarum/playwright/forms";
import { signIn } from "../sign-in.ts";
import { categoryForm } from "./categories.form.ts";

// The plain page creates the category, then uploads its image: a bad image is only rejected once
// the category exists. The React page sends both in one multipart request, so it runs them.
const twoRequests = "the page creates the category before the API checks the image";

register([
  formSuite(categoryForm, {
    boundaries: true,
    signIn,
    tags: ["forms"],
    a11y: true,
    skip:
      process.env.DEMO_WEB_KIT === "react"
        ? {}
        : {
            "rejects image of type text/plain": twoRequests,
            "rejects image over 1 MB": twoRequests,
          },
  }),
]);
