import { type Context, Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { ApiError } from "../errors.ts";
import type { Job, Store } from "../store.ts";
import { findById } from "./crud.ts";

/** How long a job takes: long enough that a client has to poll. */
export const JOB_SECONDS = 1.5;

/** Starts a job that makes `file`, ready `JOB_SECONDS` from now. */
export function exportJob(store: Store, ownerId: number, file: Job["file"]) {
  const job: Job = {
    id: store.nextId("jobs"),
    kind: "products_export",
    owner_id: ownerId,
    created_at: store.timestamp(),
    readyAt: store.clock() + JOB_SECONDS * 1000,
    file,
  };
  store.jobs.set(job.id, job);
  return view(store, job);
}

/** What a client sees of a job: its status and, once done, where to download its file. */
function view(store: Store, job: Job) {
  const done = store.clock() >= job.readyAt;
  return {
    id: job.id,
    kind: job.kind,
    status: done ? ("done" as const) : ("pending" as const),
    created_at: job.created_at,
    download_url: done ? `/api/v1/jobs/${job.id}/download` : null,
  };
}

/** Your own jobs only: someone else's is a 404, as if it did not exist. */
function ownJob(c: Context<AppEnv>) {
  const job = findById(c.var.store.jobs, c.req.param("id"));
  if (job.owner_id !== c.var.user.id) throw new ApiError(404, "Not found.", "not_found");
  return job;
}

/**
 * `/jobs/:id`: a job's status (poll it until `done`), and `/jobs/:id/download`, its file, 409
 * until it is done.
 */
export const jobs = new Hono<AppEnv>()
  .get("/:id{[0-9]+}", (c) => {
    const job = ownJob(c);
    const shown = view(c.var.store, job);
    // While pending, a hint of when to ask again, as `Retry-After` does for 503s.
    return c.json({ data: shown }, 200, shown.status === "pending" ? { "retry-after": "1" } : {});
  })
  .get("/:id{[0-9]+}/download", (c) => {
    const job = ownJob(c);
    if (view(c.var.store, job).status !== "done") {
      throw new ApiError(409, "The file is not ready yet.", "not_ready");
    }
    return c.body(job.file.body, 200, {
      "content-type": job.file.type,
      "content-disposition": `attachment; filename="${job.file.name}"`,
    });
  });
