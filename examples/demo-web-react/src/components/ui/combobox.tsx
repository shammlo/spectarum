import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { cn } from "cn";
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";

// shadcn/ui's Combobox (base-nova) on Base UI, trimmed to what the demo uses: a text input that
// filters a list, with a chevron to open it. The input is styled like Input.

const Combobox = ComboboxPrimitive.Root;

function ComboboxInput({ className, ...props }: ComboboxPrimitive.Input.Props) {
  return (
    <div data-slot="combobox-input-wrapper" className={cn("relative w-full", className)}>
      <ComboboxPrimitive.Input
        data-slot="combobox-input"
        className="h-10 w-full min-w-0 rounded-lg border border-input bg-transparent py-1 pe-9 ps-2.5 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30"
        {...props}
      />
      <ComboboxPrimitive.Trigger
        data-slot="combobox-trigger"
        aria-label="Open the list"
        className="absolute inset-y-0 end-1 my-auto flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
      >
        <ChevronDownIcon className="size-4" />
      </ComboboxPrimitive.Trigger>
    </div>
  );
}

function ComboboxContent({
  className,
  sideOffset = 6,
  ...props
}: ComboboxPrimitive.Popup.Props & Pick<ComboboxPrimitive.Positioner.Props, "sideOffset">) {
  return (
    <ComboboxPrimitive.Portal>
      <ComboboxPrimitive.Positioner sideOffset={sideOffset} className="isolate z-50">
        <ComboboxPrimitive.Popup
          data-slot="combobox-content"
          className={cn(
            "group/combobox-content relative max-h-(--available-height) w-(--anchor-width) max-w-(--available-width) origin-(--transform-origin) overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className,
          )}
          {...props}
        />
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

function ComboboxList({ className, ...props }: ComboboxPrimitive.List.Props) {
  return (
    <ComboboxPrimitive.List
      data-slot="combobox-list"
      className={cn(
        "max-h-72 scroll-py-1 overflow-y-auto overscroll-contain p-1 data-empty:p-0",
        className,
      )}
      {...props}
    />
  );
}

function ComboboxItem({ className, children, ...props }: ComboboxPrimitive.Item.Props) {
  return (
    <ComboboxPrimitive.Item
      data-slot="combobox-item"
      className={cn(
        "relative flex w-full cursor-default items-center gap-2 rounded-md py-1.5 pe-8 ps-2 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
      <ComboboxPrimitive.ItemIndicator
        render={
          <span className="pointer-events-none absolute end-2 flex size-4 items-center justify-center" />
        }
      >
        <CheckIcon className="size-4" />
      </ComboboxPrimitive.ItemIndicator>
    </ComboboxPrimitive.Item>
  );
}

function ComboboxEmpty({ className, ...props }: ComboboxPrimitive.Empty.Props) {
  return (
    <ComboboxPrimitive.Empty
      data-slot="combobox-empty"
      className={cn(
        "hidden w-full justify-center py-3 text-center text-sm text-muted-foreground group-data-empty/combobox-content:flex",
        className,
      )}
      {...props}
    />
  );
}

/**
 * A multiple combobox's input: the picked items as chips (each with a remove button) and the
 * text input after them, in one box styled like Input. `label` names each chip.
 */
function ComboboxChipsInput<Item>({
  id,
  label,
  placeholder,
  invalid,
}: {
  id: string;
  label: (item: Item) => string;
  placeholder?: string;
  invalid?: boolean;
}) {
  return (
    <ComboboxPrimitive.InputGroup
      data-slot="combobox-chips"
      aria-invalid={invalid || undefined}
      className="flex min-h-10 w-full cursor-text flex-wrap items-center gap-1 rounded-lg border border-input bg-transparent px-1.5 py-1 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30"
    >
      <ComboboxPrimitive.Value>
        {(value: Item[]) => (
          <ComboboxPrimitive.Chips
            className="flex w-full flex-wrap items-center gap-1"
            aria-label={value.length > 0 ? "Picked" : undefined}
          >
            {value.map((item) => (
              <ComboboxPrimitive.Chip
                key={label(item)}
                aria-label={label(item)}
                className="flex h-7 items-center gap-1 rounded-md bg-secondary ps-2 pe-1 text-sm text-secondary-foreground outline-none focus-within:ring-2 focus-within:ring-ring/50 data-highlighted:bg-accent"
              >
                {label(item)}
                <ComboboxPrimitive.ChipRemove
                  aria-label={`Remove ${label(item)}`}
                  className="flex size-5 items-center justify-center rounded-sm hover:bg-muted"
                >
                  <XIcon className="size-3.5" />
                </ComboboxPrimitive.ChipRemove>
              </ComboboxPrimitive.Chip>
            ))}
            <ComboboxPrimitive.Input
              id={id}
              placeholder={value.length > 0 ? "" : placeholder}
              className="h-7 min-w-16 flex-1 bg-transparent px-1 text-base outline-none placeholder:text-muted-foreground md:text-sm"
            />
          </ComboboxPrimitive.Chips>
        )}
      </ComboboxPrimitive.Value>
    </ComboboxPrimitive.InputGroup>
  );
}

export {
  Combobox,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
};
