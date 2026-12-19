import { useEffect } from "react";
import { Link } from "react-router";
import { Logo } from "@/components/logo";

/** The frame of the pages outside the app: forgot and reset password, the demo outbox. */
export function AuthCard({
  title,
  description,
  wide = false,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  wide?: boolean;
  children: React.ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · Spectarum Store`;
  }, [title]);
  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/60 p-4 sm:p-8">
      <div
        className={`flex w-full flex-col gap-6 rounded-2xl border bg-card p-8 shadow-sm sm:p-10 ${wide ? "max-w-2xl" : "max-w-md"}`}
      >
        <Link
          to="/login"
          className="flex w-fit items-center gap-2.5"
          aria-label="Spectarum Store: sign in"
        >
          <Logo className="h-8" />
          <span className="font-heading text-lg font-semibold tracking-tight">Spectarum Store</span>
        </Link>
        <div className="flex flex-col gap-1.5">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {children}
      </div>
    </main>
  );
}
