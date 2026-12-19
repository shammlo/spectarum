import { CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

// A date field: type `YYYY-MM-DD`, or pick a day from the calendar the button opens. The
// typed text is the value, so a form (and a test) can fill it like any input; the calendar
// writes the same text. Days are plain calendar dates (no time zone), done in UTC.

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const today = () => {
  const now = new Date();
  return iso(now.getFullYear(), now.getMonth(), now.getDate());
};

/** `YYYY-MM-DD` as [year, month 0-11, day], or null when it is not a real day. */
function parse(text: string): [number, number, number] | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const date = new Date(Date.UTC(y, m, d));
  return date.getUTCMonth() === m && date.getUTCDate() === d ? [y, m, d] : null;
}

/** The day `days` after `text`. */
function addDays(text: string, days: number): string {
  const [y, m, d] = parse(text) ?? (parse(today()) as [number, number, number]);
  const date = new Date(Date.UTC(y, m, d + days));
  return iso(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** A month of days to pick from, Monday first; arrow keys move by day and week. */
function Calendar({ value, onPick }: { value: string; onPick: (day: string) => void }) {
  const start = parse(value) ?? (parse(today()) as [number, number, number]);
  const [month, setMonth] = useState<[number, number]>([start[0], start[1]]);
  const [focused, setFocused] = useState(iso(...start));
  const grid = useRef<HTMLDivElement>(null);
  const [year, monthIndex] = month;

  // Keep the focused day's button focused as it moves, once the grid has focus.
  useEffect(() => {
    if (!grid.current?.contains(document.activeElement)) return;
    grid.current.querySelector<HTMLButtonElement>(`[data-day="${focused}"]`)?.focus();
  }, [focused]);

  const first = new Date(Date.UTC(year, monthIndex, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => iso(year, monthIndex, i + 1)),
  ];
  const title = first.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const now = today();

  const move = (by: number) => {
    const next = new Date(Date.UTC(year, monthIndex + by, 1));
    setMonth([next.getUTCFullYear(), next.getUTCMonth()]);
  };

  function onKeyDown(event: React.KeyboardEvent) {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const step = {
      ArrowLeft: rtl ? 1 : -1,
      ArrowRight: rtl ? -1 : 1,
      ArrowUp: -7,
      ArrowDown: 7,
    }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = addDays(focused, step);
    const [y, m] = parse(next) as [number, number, number];
    setMonth([y, m]);
    setFocused(next);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Previous month"
          onClick={() => move(-1)}
        >
          <ChevronLeft className="rtl:rotate-180" />
        </Button>
        <span className="text-sm font-medium" aria-live="polite">
          {title}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Next month"
          onClick={() => move(1)}
        >
          <ChevronRight className="rtl:rotate-180" />
        </Button>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a group of day buttons with arrow-key movement, not a form fieldset. */}
      <div
        ref={grid}
        role="group"
        aria-label={title}
        onKeyDown={onKeyDown}
        className="grid grid-cols-7 gap-0.5"
      >
        {WEEKDAYS.map((day) => (
          <span
            key={day}
            aria-hidden="true"
            className="py-1 text-center text-xs text-muted-foreground"
          >
            {day}
          </span>
        ))}
        {cells.map((day, index) => {
          // biome-ignore lint/suspicious/noArrayIndexKey: the blank cells before the 1st never move.
          if (!day) return <span key={`lead-${index}`} />;
          const label = new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          });
          const selected = day === value;
          return (
            <button
              key={day}
              type="button"
              data-day={day}
              aria-label={label}
              aria-pressed={selected}
              tabIndex={day === focused ? 0 : -1}
              onClick={() => onPick(day)}
              className={cn(
                "flex size-8 items-center justify-center rounded-md text-sm tabular-nums outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                day === now && "font-semibold text-primary",
                selected && "bg-primary text-primary-foreground hover:bg-primary/90",
              )}
            >
              {Number(day.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DatePicker({
  id,
  value,
  onChange,
  onBlur,
  invalid,
  className,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("relative w-full sm:w-48", className)}>
      <Input
        id={id}
        value={value}
        placeholder="YYYY-MM-DD"
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={invalid}
        className="pe-10"
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Open calendar"
              className="absolute inset-y-0 end-1 my-auto"
            />
          }
        >
          <CalendarIcon />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-auto">
          <Calendar
            value={value}
            onPick={(day) => {
              onChange(day);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
