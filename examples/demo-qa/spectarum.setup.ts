import { configure } from "@spectarum/vitest";
import * as resources from "./resources.ts";
import config from "./spectarum.config.ts";

// Runs in every Vitest worker before its test files.
configure({ config, resources });
