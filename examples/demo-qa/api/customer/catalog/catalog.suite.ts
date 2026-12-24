import { crudSuite } from "@spectarum/core";
import { catalog } from "./catalog.resource.ts";

// Anyone may look: there is no "without credentials" to refuse.
export default crudSuite(catalog, { title: "Catalogue" });
