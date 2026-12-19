import { Eye, Pencil } from "lucide-react";
import { Fragment } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

// A small markdown: headings, paragraphs, lists, code blocks, and **bold**, *italic*, `code`
// and [links](https://…) inline. It builds React elements, never HTML, so text a user typed
// cannot become markup; links go only to http(s).

type Inline = React.ReactNode[];

const INLINE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string, key: string): Inline {
  return text.split(INLINE).map((part, index) => {
    const at = `${key}-${index}`;
    if (/^\*\*.+\*\*$/.test(part)) return <strong key={at}>{part.slice(2, -2)}</strong>;
    if (/^(\*|_).+(\*|_)$/.test(part)) return <em key={at}>{part.slice(1, -1)}</em>;
    if (/^`.+`$/.test(part)) {
      return (
        <code key={at} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
          {part.slice(1, -1)}
        </code>
      );
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const href = link[2] ?? "";
      return /^https?:\/\//.test(href) ? (
        <a
          key={at}
          href={href}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-4"
        >
          {link[1]}
        </a>
      ) : (
        <Fragment key={at}>{link[1]}</Fragment>
      );
    }
    return <Fragment key={at}>{part}</Fragment>;
  });
}

export function Markdown({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? "";
    const key = `b${i}`;
    if (line.trim() === "") {
      i++;
      continue;
    }
    if (line.startsWith("```")) {
      const code: string[] = [];
      for (i++; i < lines.length && !(lines[i] ?? "").startsWith("```"); i++)
        code.push(lines[i] ?? "");
      i++;
      blocks.push(
        <pre key={key} className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">
          {code.join("\n")}
        </pre>,
      );
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const depth = (heading[1]?.length ?? 1) - 1;
      // `#` renders as an h3, so a description never outranks the page's own headings.
      const Heading = (["h3", "h4", "h5"] as const)[depth] ?? "h5";
      const size = ["text-lg", "text-base", "text-sm"][depth];
      blocks.push(
        <Heading key={key} className={`${size} font-semibold`}>
          {inline(heading[2] ?? "", key)}
        </Heading>,
      );
      i++;
      continue;
    }
    const bullet = /^\s*([-*]|\d+\.)\s+/;
    if (bullet.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      for (; i < lines.length && bullet.test(lines[i] ?? ""); i++) {
        items.push((lines[i] ?? "").replace(bullet, ""));
      }
      const List = ordered ? "ol" : "ul";
      blocks.push(
        <List
          key={key}
          className={`${ordered ? "list-decimal" : "list-disc"} flex flex-col gap-1 ps-5`}
        >
          {items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: list items have no id but their place.
            <li key={index}>{inline(item, `${key}-${index}`)}</li>
          ))}
        </List>,
      );
      continue;
    }
    const paragraph: string[] = [];
    for (
      ;
      i < lines.length &&
      (lines[i] ?? "").trim() !== "" &&
      !/^(#{1,3}\s|```|\s*([-*]|\d+\.)\s)/.test(lines[i] ?? "");
      i++
    ) {
      paragraph.push(lines[i] ?? "");
    }
    blocks.push(<p key={key}>{inline(paragraph.join(" "), key)}</p>);
  }
  return <div className="flex flex-col gap-3 text-sm leading-relaxed">{blocks}</div>;
}

/** A markdown field: write in a textarea, or see it rendered. The textarea keeps `id`. */
export function MarkdownEditor({
  id,
  value,
  onChange,
  onBlur,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
}) {
  return (
    <Tabs defaultValue="write">
      <TabsList>
        <TabsTrigger value="write">
          <Pencil />
          Write
        </TabsTrigger>
        <TabsTrigger value="preview">
          <Eye />
          Preview
        </TabsTrigger>
      </TabsList>
      {/* The textarea stays mounted while previewing, so the form keeps the field. */}
      <TabsContent value="write" keepMounted>
        <Textarea
          id={id}
          rows={5}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          aria-invalid={invalid}
          placeholder="**Bold**, *italic*, `code`, - lists, [links](https://example.com)"
          className="font-mono text-sm"
        />
      </TabsContent>
      <TabsContent value="preview" className="min-h-28 rounded-lg border p-3">
        {value.trim() ? (
          <Markdown text={value} />
        ) : (
          <p className="text-sm text-muted-foreground">Nothing to preview.</p>
        )}
      </TabsContent>
    </Tabs>
  );
}
