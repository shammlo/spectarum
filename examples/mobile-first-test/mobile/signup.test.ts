import { formSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { signupForm } from "../forms/signup.form.ts";
import { app } from "./app.ts";

register([formSuite(signupForm, { app })]);
