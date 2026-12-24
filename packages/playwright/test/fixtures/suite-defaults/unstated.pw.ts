import { crudSuite, defineResource } from "@spectarum/core";
import { register } from "@spectarum/playwright";

// States no permission, which the config's suites.api tests: no test of the run may start.
register([crudSuite(defineResource({ platform: "api", path: "/staff", create: true }))]);
