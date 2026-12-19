import { crudSuite } from "@spectarum/core";
import { orderNotes } from "./notes.resource.ts";

export default crudSuite(orderNotes, { title: "Order notes" });
