// spectarum.setup.ts
import { configure } from "@spectarum/vitest";
import * as resources from "./resources/index.ts";
import config from "./spectarum.config.ts";

configure({ config, resources });
