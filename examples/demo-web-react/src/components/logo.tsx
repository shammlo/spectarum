import { cn } from "@/lib/utils";

/** Spectarum's mark (docs/assets/logo.svg), its dark strokes in the text colour. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 6 64 48"
      className={cn("h-8 w-auto", className)}
      aria-hidden="true"
    >
      <line x1="0" y1="43" x2="22" y2="34" stroke="currentColor" strokeWidth="3.5" />
      <polygon points="36,25 38,28.5 64,19 64,11" fill="#3d3df5" />
      <polygon points="38.4,30 40,33.5 64,30 64,22" fill="#0fa892" />
      <polygon points="40.4,35 42,38.5 64,41 64,33" fill="#f09a12" />
      <polygon points="42.4,40 44,43.5 64,52 64,44" fill="#ec4867" />
      <polygon points="29,8 47,52 11,52" fill="currentColor" />
    </svg>
  );
}
