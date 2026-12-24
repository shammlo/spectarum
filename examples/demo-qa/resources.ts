// Every platform's resources in one registry: the config's types and the runners' `api` fixture
// (`api.products`, `api.partnerProducts`) come from it. Names must be unique across platforms.
export * from "./api/admin/index.ts";
export * from "./api/customer/index.ts";
export * from "./api/partner/index.ts";
