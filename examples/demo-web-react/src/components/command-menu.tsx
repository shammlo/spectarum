import { CornerDownLeft, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// ⌘K (Ctrl+K): a dialog that finds a page by typing and opens it with Enter. Arrow keys move
// through the matches; Escape closes it.

export interface Command {
  label: string;
  group: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  keywords?: string;
}

export function CommandMenu({ commands }: { commands: Command[] }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((now) => !now);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) {
      setText("");
      setActive(0);
    }
  }, [open]);

  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = commands.filter((command) => {
    const haystack = `${command.label} ${command.group} ${command.keywords ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });

  function go(command: Command | undefined) {
    if (!command) return;
    setOpen(false);
    void navigate(command.to);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(index + 1, matches.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(matches[active]);
    }
  }

  const groups = [...new Set(matches.map((command) => command.group))];

  return (
    <>
      <Button
        variant="outline"
        className="h-8 w-full justify-start gap-2 text-muted-foreground sm:w-56"
        onClick={() => setOpen(true)}
      >
        <Search />
        {/* English text in a right-to-left page: dir keeps the … and the ⌘ where they belong. */}
        <span dir="ltr">Go to…</span>
        <kbd dir="ltr" className="ms-auto rounded border bg-muted px-1.5 font-mono text-[10px]">
          ⌘K
        </kbd>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-lg" showCloseButton={false}>
          <DialogTitle className="sr-only">Go to a page</DialogTitle>
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="size-4 text-muted-foreground" aria-hidden="true" />
            <input
              autoFocus
              role="combobox"
              aria-expanded="true"
              aria-controls="command-list"
              aria-activedescendant={matches[active] ? `command-${active}` : undefined}
              aria-label="Page to go to"
              placeholder="Type a page or an action…"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div id="command-list" role="listbox" className="max-h-80 overflow-y-auto p-1">
            {matches.length === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">Nothing matches.</p>
            )}
            {groups.map((group) => (
              // biome-ignore lint/a11y/useSemanticElements: an option group inside a listbox, which a fieldset cannot be.
              <div key={group} role="group" aria-label={group}>
                <p className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">{group}</p>
                {matches.map((command, index) =>
                  command.group !== group ? null : (
                    <div
                      key={command.to + command.label}
                      id={`command-${index}`}
                      role="option"
                      tabIndex={-1}
                      aria-selected={index === active}
                      onMouseMove={() => setActive(index)}
                      onClick={() => go(command)}
                      onKeyDown={() => {}}
                      className={cn(
                        "flex cursor-default items-center gap-2 rounded-md px-2 py-2 text-sm",
                        index === active && "bg-accent text-accent-foreground",
                      )}
                    >
                      <command.icon className="size-4 text-muted-foreground" />
                      {command.label}
                      {index === active && (
                        <CornerDownLeft className="ms-auto size-3.5 text-muted-foreground" />
                      )}
                    </div>
                  ),
                )}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
