import { register } from "@spectarum/playwright";
import signInSuite from "./sign-in.suite.ts";

register({ signIn: signInSuite });
