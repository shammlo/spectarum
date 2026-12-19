import { test } from "@playwright/test";
import { signInSuite } from "../src/forms/index.js";
import { register } from "../src/index.js";
import { options, serveLogin, spec } from "./login.js";

// The project records traces on failure; a sign-in suite runs only where nothing is recorded.
test.use({ trace: "off", video: "off" });

register([
  signInSuite(spec, { ...options, title: "registered login", beforeOpen: (p) => serveLogin(p) }),
]);
