import { crudSuite } from "@spectarum/core";
import { roles, users } from "./access.resource.ts";

export const rolesSuite = crudSuite(roles, { title: "Roles" });
export const usersSuite = crudSuite(users, { title: "Users" });
