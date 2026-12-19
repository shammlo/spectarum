import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, formData } from "@/lib/api";

// Imports products from a CSV file: all rows or none. When rows are wrong, the API answers 422
// with an error per row and column (`{ rows: [{}, { price: ["..."] }] }`); the dialog lists them
// by the file's line numbers, so they can be fixed in the file.

const TEMPLATE =
  'name,sku,price,stock,category,tags\nTable Lamp,LAMP-100,49.90,10,Lighting,"new,eco"\nBar Stool,STOOL-100,89,,Furniture,\n';

interface RowError {
  line: number;
  column: string;
  message: string;
}

export function ProductImport({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [rows, setRows] = useState<RowError[]>([]);
  const [busy, setBusy] = useState(false);

  function reset() {
    setFile(null);
    setFileError("");
    setRows([]);
  }

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    setFileError("");
    setRows([]);
    if (!file) {
      setFileError("Choose a CSV file.");
      return;
    }
    setBusy(true);
    const response = await api("POST", "/products/import", formData({}, { file }));
    setBusy(false);
    if (response.ok) {
      const count = response.data.data.created;
      toast.success(`Imported ${count} ${count === 1 ? "product" : "products"}.`);
      reset();
      onImported();
      return;
    }
    const body = response.data ?? {};
    setFileError([...(body.file ?? []), body.detail].filter(Boolean).join(" "));
    const found: RowError[] = [];
    (body.rows ?? []).forEach((row: Record<string, string[]>, index: number) => {
      for (const [column, messages] of Object.entries(row)) {
        // Line 1 is the header: the first row is line 2.
        found.push({ line: index + 2, column, message: messages.join(" ") });
      }
    });
    setRows(found);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={upload} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Import products</DialogTitle>
            <DialogDescription>
              A CSV with a header row: name, sku, price, and category by its name; stock, tags,
              description and discount_percent are optional. Every row is checked; if one is wrong,
              none are imported.
            </DialogDescription>
          </DialogHeader>
          <Field data-invalid={fileError !== ""}>
            <FieldLabel htmlFor="import-file">CSV file</FieldLabel>
            <Input
              id="import-file"
              type="file"
              accept=".csv,text/csv"
              aria-invalid={fileError !== ""}
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setFileError("");
                setRows([]);
              }}
            />
            <FieldDescription>
              <a
                href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}
                download="products-template.csv"
                className="underline underline-offset-4"
              >
                Download a template
              </a>
            </FieldDescription>
            {fileError && <FieldError>{fileError}</FieldError>}
          </Field>
          {rows.length > 0 && (
            <div role="alert" className="flex flex-col gap-2">
              <p className="text-sm text-destructive">
                {rows.length === 1 ? "1 problem" : `${rows.length} problems`} in the file. Nothing
                was imported.
              </p>
              <div className="max-h-56 overflow-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Line</TableHead>
                      <TableHead>Column</TableHead>
                      <TableHead>Problem</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={`${row.line}-${row.column}`}>
                        <TableCell className="tabular-nums">{row.line}</TableCell>
                        <TableCell>
                          <code className="text-xs">{row.column}</code>
                        </TableCell>
                        <TableCell className="whitespace-normal">{row.message}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? "Importing…" : "Import"}
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
