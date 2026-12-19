import { crudSuite } from "@spectarum/core";
import { customers } from "./customers.resource.ts";

export default crudSuite(customers, { title: "Customers" });
