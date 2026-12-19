import { register } from "@spectarum/vitest";
import partnerProducts from "../products/products.suite.ts";

// The same suites as the partner modules' spec files, on Vitest.
register({ partnerProducts });
