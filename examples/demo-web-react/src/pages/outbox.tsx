import { Inbox, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { AuthCard } from "@/components/auth-card";
import { Button } from "@/components/ui/button";

// The demo outbox (/app/outbox): the emails the demo API "sent", read from its dev-only
// `GET /__outbox`. No mail server needed: a password-reset link shows up here, ready to open.

interface Email {
  id: number;
  to: string;
  subject: string;
  text: string;
  link: string | null;
  sent_at: string;
}

export function Outbox() {
  const [emails, setEmails] = useState<Email[] | null>(null);
  const [reloads, setReloads] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloads reads the outbox again.
  useEffect(() => {
    void fetch("/__outbox")
      .then((response) => (response.ok ? response.json() : { data: [] }))
      .then((body) => setEmails(body.data));
  }, [reloads]);

  async function clear() {
    await fetch("/__outbox", { method: "DELETE" });
    setReloads((n) => n + 1);
  }

  return (
    <AuthCard
      title="Demo outbox"
      description="Every email the demo API sent, newest first. Nothing leaves the server."
      wide
    >
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => setReloads((n) => n + 1)}>
          <RefreshCw />
          Refresh
        </Button>
        {emails && emails.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => void clear()}>
            <Trash2 />
            Empty the outbox
          </Button>
        )}
        <Link to="/login" className="ms-auto self-center text-sm underline underline-offset-4">
          Sign in
        </Link>
      </div>
      {emails?.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <Inbox className="size-6" aria-hidden="true" />
          No emails yet. Ask for a password reset to send one.
        </div>
      )}
      <ul className="flex flex-col gap-3">
        {emails?.map((email) => (
          <li key={email.id}>
            <article
              className="flex flex-col gap-2 rounded-lg border p-4 text-sm"
              aria-labelledby={`email-${email.id}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id={`email-${email.id}`} className="font-medium">
                  {email.subject}
                </h2>
                <time dateTime={email.sent_at} className="text-xs text-muted-foreground">
                  {email.sent_at.replace("T", " ").slice(0, 16)}
                </time>
              </div>
              <p className="text-xs text-muted-foreground">To: {email.to}</p>
              <p className="whitespace-pre-line">{email.text}</p>
              {email.link && (
                <Button
                  className="self-start"
                  nativeButton={false}
                  render={<a href={email.link} />}
                >
                  Open the link
                </Button>
              )}
            </article>
          </li>
        ))}
      </ul>
    </AuthCard>
  );
}
