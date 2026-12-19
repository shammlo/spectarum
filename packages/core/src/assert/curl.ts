import type { SentRequest } from "../http/response.js";

/**
 * A cURL command that reproduces a request. Built from the recorded request, whose
 * secrets are already masked, so it is safe to print; replace `[redacted]` to run it.
 */
export function toCurl(request: SentRequest): string {
  const parts = [`curl -X ${request.method} ${quote(request.url)}`];
  for (const [name, value] of Object.entries(request.headers)) {
    if (name === "content-length" || name === "accept-encoding") continue;
    parts.push(`-H ${quote(`${name}: ${value}`)}`);
  }
  if (request.form) {
    // curl sets the multipart content type, with its boundary, itself.
    for (const field of request.form) {
      parts.push(
        "file" in field
          ? `-F ${quote(`${field.name}=@${field.file.name}${field.file.type ? `;type=${field.file.type}` : ""}`)}`
          : `--form-string ${quote(`${field.name}=${field.value}`)}`,
      );
    }
  } else if (request.body !== undefined) {
    parts.push(
      PLACEHOLDER.test(request.body)
        ? `# body: ${request.body}`
        : `--data-raw ${quote(request.body)}`,
    );
  }
  return parts.join(" \\\n  ");
}

/** Bodies the client records as a description instead of content. */
const PLACEHOLDER = /^\[(multipart form data|\d+ bytes)\]$/;

/** POSIX single-quoting. */
function quote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
