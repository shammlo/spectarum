/**
 * Plumbing other Spectarum packages share: `@spectarum/core/internal`. Not part of the public
 * API: it may change in any release, without notice.
 */
export { permissionSet } from "./access/access.js";
export { fromPointer } from "./api-errors/adapters.js";
export { categoryFor, fieldIssue, kindFromCode, kindFromMessage } from "./api-errors/classify.js";
export { formatMismatches } from "./assert/error.js";
export { hostProblem } from "./config/config.js";
export { isEnvRef, resolveEnvRef } from "./config/env.js";
export { passwordLength, passwordRulesOf, passwordValue } from "./data/password.js";
export {
  bodyFieldsOf,
  bodyKeysOf,
  createFieldsOf,
  extraFields,
  fieldsOf,
  hintsOf,
  jsonSchemaOf,
  resolve,
} from "./data/schema.js";
export { type DataModule, installedData } from "./data/source.js";
export { bodyUnionOf, branchSchema } from "./data/union.js";
export { jwtExpiry, parseSetCookies, splitSetCookie, tokenExpiry } from "./http/auth.js";
export { isPlainObject, toCamelCase, toSnakeCase, transformKeys } from "./http/case.js";
export { httpClient, sentRequest } from "./http/client.js";
export { describeForm, formFields, hasFile, toFormData } from "./http/form.js";
export { parseBody, shapeBody } from "./http/response.js";
export { buildUrl } from "./http/url.js";
export { actionTarget, validBody } from "./plan/action-cases.js";
export { browserProblems } from "./plan/browser.js";
export { declarePlan, rootsOf } from "./plan/declare.js";
export { type Defaults, rebuildable, withDefaults } from "./plan/defaults.js";
export { executeCase } from "./plan/execute.js";
export { unknownIdFor } from "./plan/invalid.js";
export { rejectUnknown } from "./plan/keys.js";
export { isCase, isSuite, planCases, requestOf, type SuiteRequest } from "./plan/plan.js";
export { actionNamed, isAction, sendAction } from "./resources/action.js";
export { linkQuery, pagingOf } from "./resources/pagination.js";
export { fillPath, joinPath, pathParamNames } from "./resources/path.js";
export {
  endpointOf,
  hasOperation,
  isDependencyRef,
  isResource,
  operationsOf,
  parseEndpoint,
} from "./resources/resource.js";
export { headerProblems } from "./resources/response-headers.js";
export { closeAtEnd, closeOpened } from "./run/closing.js";
export {
  compactUnique,
  createRunContext,
  generateRunId,
  holdsMarkedValue,
  resolveRunId,
  runStartedAt,
  uniqueDigits,
} from "./run/run-context.js";
export { isSecret } from "./secrets/secret.js";
export { describePick } from "./session/factory.js";
export { percentile } from "./session/latency.js";
