import { useEffect } from "react";
import { cn } from "@/lib/utils";

/** A page's frame: its title in the tab and an h1. */
export function Page({
  title,
  heading = title,
  wide = false,
  children,
}: {
  title: string;
  heading?: React.ReactNode;
  wide?: boolean;
  children: React.ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · Spectarum Store`;
  }, [title]);
  return (
    // A div: the app shell's SidebarInset is the page's <main>.
    <div
      className={cn(
        "mx-auto flex w-full flex-col gap-6 px-4 py-10",
        wide ? "max-w-5xl" : "max-w-lg",
      )}
    >
      <h1 className="font-heading text-2xl font-semibold tracking-tight">{heading}</h1>
      {children}
    </div>
  );
}

/** A form's message for errors no field holds. */
export function FormAlert({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
    >
      {children}
    </p>
  );
}
