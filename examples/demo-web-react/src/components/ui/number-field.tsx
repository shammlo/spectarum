import { NumberField as NumberFieldPrimitive } from "@base-ui/react/number-field";
import { cn } from "cn";
import { MinusIcon, PlusIcon } from "lucide-react";

// A number stepper on Base UI's NumberField: − and + buttons around a text input that takes
// typed numbers too, the same height as Input.

function NumberField({
  id,
  className,
  invalid,
  ...props
}: NumberFieldPrimitive.Root.Props & { invalid?: boolean }) {
  return (
    // The Root takes the input's id: its buttons' aria-controls name it.
    <NumberFieldPrimitive.Root
      id={id}
      data-slot="number-field"
      className={cn("w-40", className)}
      {...props}
    >
      <NumberFieldPrimitive.Group
        aria-invalid={invalid || undefined}
        className="flex h-10 w-full items-stretch overflow-hidden rounded-lg border border-input transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30"
      >
        <NumberFieldPrimitive.Decrement
          aria-label="Decrease"
          className="flex w-9 items-center justify-center border-e text-muted-foreground hover:bg-muted disabled:opacity-50"
        >
          <MinusIcon className="size-4" />
        </NumberFieldPrimitive.Decrement>
        <NumberFieldPrimitive.Input
          aria-invalid={invalid || undefined}
          className="w-full min-w-0 bg-transparent px-2 text-center text-base tabular-nums outline-none md:text-sm"
        />
        <NumberFieldPrimitive.Increment
          aria-label="Increase"
          className="flex w-9 items-center justify-center border-s text-muted-foreground hover:bg-muted disabled:opacity-50"
        >
          <PlusIcon className="size-4" />
        </NumberFieldPrimitive.Increment>
      </NumberFieldPrimitive.Group>
    </NumberFieldPrimitive.Root>
  );
}

export { NumberField };
