import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import { Button } from "@/components/ui/button";

/**
 * What a route shows when it throws: the error with a way out. `inline` inside the app shell
 * (the sidebar stays), full screen otherwise.
 */
export function RouteError({ inline = false }: { inline?: boolean }) {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFound inline={inline} />;
  const detail = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : String(error);
  return (
    <ErrorCard
      inline={inline}
      title="Something went wrong"
      text="This page hit an error while loading. Reloading often fixes it."
      detail={detail}
    />
  );
}

/** An address no page answers to. */
export function NotFound({ inline = true }: { inline?: boolean }) {
  return (
    <ErrorCard inline={inline} title="Page not found" text="There is no page at this address." />
  );
}

function ErrorCard({
  inline,
  title,
  text,
  detail,
}: {
  inline: boolean;
  title: string;
  text: string;
  detail?: string;
}) {
  useEffect(() => {
    document.title = `${title} · Spectarum Store`;
  }, [title]);

  return (
    <div
      className={
        inline
          ? "flex flex-1 items-center justify-center p-4 py-16"
          : "flex min-h-svh items-center justify-center bg-muted/60 p-4"
      }
    >
      <div
        role="alert"
        className="flex w-full max-w-md flex-col gap-4 rounded-2xl border bg-card p-8 shadow-sm"
      >
        <span className="flex size-10 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
          <TriangleAlert className="size-5" aria-hidden="true" />
        </span>
        <div className="flex flex-col gap-1.5">
          <h1 className="font-heading text-xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">{text}</p>
        </div>
        {detail && (
          <pre className="overflow-x-auto rounded-lg bg-muted px-3 py-2 text-xs whitespace-pre-wrap">
            {detail}
          </pre>
        )}
        <div className="flex gap-2">
          {detail && <Button onClick={() => location.reload()}>Reload</Button>}
          <Button variant="outline" nativeButton={false} render={<Link to="/" />}>
            Go to the start page
          </Button>
        </div>
      </div>
    </div>
  );
}
