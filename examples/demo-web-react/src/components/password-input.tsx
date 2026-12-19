import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * A password Input with a button that shows and hides what was typed. The button is named
 * "Show", not "Show password", so the field alone answers to its "Password" label.
 */
export function PasswordInput({
  className,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "type">) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input type={visible ? "text" : "password"} className={cn("pe-10", className)} {...props} />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Show"
        aria-pressed={visible}
        aria-controls={props.id}
        onClick={() => setVisible((shown) => !shown)}
        // Centred by margins, not a translate: Button's press nudge is a translate and would
        // replace it, making the icon jump on every click.
        className="absolute inset-y-0 end-1 my-auto text-muted-foreground"
      >
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </Button>
    </div>
  );
}
