import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { FlaskConical, Package, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Logo } from "@/components/logo";
import { FormAlert } from "@/components/page";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, saveToken } from "@/lib/api";

const FEATURES = [
  { icon: Package, text: "Product and category forms, with server-side validation" },
  { icon: Users, text: "A staff table with search, filters, sorting and dialogs" },
  { icon: FlaskConical, text: "Every page tested end to end by Spectarum" },
];

// The demo API's seeded users, shown so nobody has to look them up. The store lives in memory:
// a restart puts them back as they are here.
const ACCOUNTS = [
  { role: "Admin", note: "can do everything", ...DEMO_USERS.admin },
  { role: "Viewer", note: "read only", ...DEMO_USERS.viewer },
];

export function Login() {
  const [alert, setAlert] = useState("");
  // After too many wrong passwords the API answers 429 with Retry-After: the form waits.
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const form = useRef<HTMLFormElement>(null);
  const wait = Math.max(0, Math.ceil((lockedUntil - now) / 1000));

  useEffect(() => {
    document.title = "Sign in · Spectarum Store";
  }, []);

  useEffect(() => {
    if (lockedUntil <= Date.now()) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= lockedUntil) {
        clearInterval(timer);
        setAlert("");
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  /** Puts a demo account's email and password in the form, ready to submit. */
  function fill(email: string, password: string) {
    const fields = form.current?.elements;
    if (!fields) return;
    (fields.namedItem("email") as HTMLInputElement).value = email;
    (fields.namedItem("password") as HTMLInputElement).value = password;
    setAlert("");
    (fields.namedItem("password") as HTMLInputElement).focus();
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAlert("");
    const data = new FormData(event.currentTarget);
    const response = await api("POST", "/auth/login", {
      email: data.get("email"),
      password: data.get("password"),
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after")) || 30;
      setNow(Date.now());
      setLockedUntil(Date.now() + seconds * 1000);
      setAlert("Too many failed sign-in attempts.");
      return;
    }
    if (!response.ok) {
      setAlert(response.data?.detail ?? "Sign in failed.");
      return;
    }
    saveToken(response.data.access_token);
    const next = new URLSearchParams(location.search).get("next");
    // Only paths inside the app, never another site.
    location.assign(next?.startsWith("/app/") ? next : "/app/dashboard");
  }

  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/60 p-4 sm:p-8">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl border bg-card shadow-sm md:grid-cols-2">
        <section className="flex flex-col gap-8 p-8 sm:p-10">
          <div className="flex items-center gap-2.5">
            <Logo className="h-10" />
            <span className="font-heading text-2xl font-semibold tracking-tight">
              Spectarum Store
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Sign in</h1>
            <p className="text-sm text-muted-foreground">
              Welcome back. Enter your details to continue.
            </p>
          </div>
          <form ref={form} onSubmit={submit} noValidate>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="login-email">Email</FieldLabel>
                <Input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  placeholder="you@company.com"
                />
              </Field>
              <Field>
                <div className="flex items-center justify-between">
                  <FieldLabel htmlFor="login-password">Password</FieldLabel>
                  <Link
                    to="/forgot-password"
                    className="text-sm underline-offset-4 hover:underline"
                  >
                    Forgot your password?
                  </Link>
                </div>
                <PasswordInput
                  id="login-password"
                  name="password"
                  autoComplete="current-password"
                />
              </Field>
              <FormAlert>
                {wait > 0
                  ? `${alert} Try again in ${wait} ${wait === 1 ? "second" : "seconds"}.`
                  : alert}
              </FormAlert>
              <Button type="submit" size="lg" className="h-10" disabled={wait > 0}>
                Sign in
              </Button>
            </FieldGroup>
          </form>
        </section>

        <aside className="flex flex-col justify-center gap-8 border-t bg-muted/40 p-8 sm:p-10 md:border-t-0 md:border-l">
          <div className="flex flex-col gap-2">
            <span className="w-fit rounded-full border bg-background px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              Demo
            </span>
            <h2 className="font-heading text-2xl font-semibold tracking-tight">Spectarum Store</h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              A small store admin built with shadcn/ui on Base UI, on top of Spectarum's demo API.
              It exists to show and test Spectarum against a real component kit. Data lives in
              memory and resets when the server restarts.
            </p>
          </div>
          <ul className="flex flex-col gap-4">
            {FEATURES.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3 text-sm">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                {text}
              </li>
            ))}
          </ul>
          <section aria-labelledby="demo-accounts" className="flex flex-col gap-3">
            <h3 id="demo-accounts" className="text-sm font-medium">
              Demo accounts
            </h3>
            <ul className="flex flex-col gap-2">
              {ACCOUNTS.map((account) => (
                <li
                  key={account.role}
                  className="flex items-center justify-between gap-3 rounded-lg border bg-background px-3 py-2.5"
                >
                  <div className="min-w-0 text-sm">
                    <p className="font-medium">
                      {account.role}{" "}
                      <span className="font-normal text-muted-foreground">· {account.note}</span>
                    </p>
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {account.email} / {account.password}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fill(account.email, account.password)}
                  >
                    Use {account.role.toLowerCase()}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </main>
  );
}
