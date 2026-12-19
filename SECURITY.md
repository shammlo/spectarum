# Security policy

Spectarum is in early release (`0.x`); only the latest version receives fixes.

Please report vulnerabilities privately through
[GitHub security advisories](https://github.com/shammlo/spectarum/security/advisories/new),
not public issues. You'll get an acknowledgement within a few days.

Spectarum handles API credentials at test time. Reports about secrets leaking into logs, reports,
traces or error messages are especially welcome.

## What Spectarum keeps out of reports

- Values from `env.secret()`, and every token a login returns, are masked wherever they appear:
  failure messages, cURL reproductions, request logs.
- Headers and fields whose names say they hold a credential (`authorization`, `new_password`,
  `x-auth-token`, `client_secret`, `otp`…) are masked whatever they hold, in JSON, multipart and
  form-encoded bodies alike. `isSensitiveKey(name)` says which names count.
- On Playwright, Spectarum's own requests are kept out of traces, which record each request whole
  and usually end up in CI artifacts. A failed test lists them, masked, in a `spectarum: requests`
  attachment. `traceRequests: true` puts them back in traces, credentials included: for local
  debugging only.
- Traces still record what your pages send. A page signed in by `signIn` sends its session token
  with every request, as in any Playwright trace of a signed-in app: treat traces of signed-in
  pages as sensitive.
