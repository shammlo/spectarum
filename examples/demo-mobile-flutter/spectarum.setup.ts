// The React Native demo's config and resources: the same API, the same specs.

import { configure } from "@spectarum/vitest";
import * as resources from "@spectarum-examples/demo-mobile-rn/resources/index.ts";
import config from "@spectarum-examples/demo-mobile-rn/spectarum.config.ts";

configure({ config, resources });
