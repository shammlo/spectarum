import { Columns3, MoreHorizontal, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { DatePicker } from "@/components/date-picker";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/lib/api";

// A server-side data table for any of the demo API's lists: search, filters, a date range,
// sort headers, pages, a menu to show and hide columns, row selection with bulk delete, and a
// menu of actions on each row. The API does the searching, filtering, sorting and paging.
//
// The search, filters, sort and page live in the URL (`?status=draft&ordering=-price&page=2`):
// a link opens the same view, and Back undoes a filter.

export interface Column<T> {
  id: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** The API's ordering field, when the column sorts. */
  sort?: string;
  /** Hidden until shown from the Columns menu. */
  hidden?: boolean;
  className?: string;
}

export interface Filter {
  /** The query parameter, e.g. `status`. */
  name: string;
  label: string;
  options: { value: string; label: string }[];
}

export interface RowAction<T> {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onSelect: (row: T) => void;
  destructive?: boolean;
}

interface Row {
  id: number;
}

/** The URL's parameters this table owns, besides its filters. */
const OWN = ["search", "ordering", "page", "created_after", "created_before"];

export function DataTable<T extends Row>({
  path,
  caption,
  columns,
  filters = [],
  search = true,
  dateRange = false,
  defaultOrdering = "id",
  pageSize = 10,
  actions,
  canDelete = false,
  deleteLabel = "Delete",
  deleteHint = "This cannot be undone.",
  noun = "record",
  plural = `${noun}s`,
  toolbar,
  reloadKey = 0,
}: {
  /** The API list, e.g. `/products`. Deleting a row sends `DELETE <path>/<id>`. */
  path: string;
  /** The table's accessible name. */
  caption: string;
  columns: Column<T>[];
  filters?: Filter[];
  search?: boolean;
  /** "From" and "To" dates: the API's `created_after` and `created_before`. */
  dateRange?: boolean;
  defaultOrdering?: string;
  pageSize?: number;
  /** The row's actions menu; none, and the row has no menu. */
  actions?: (row: T) => RowAction<T>[];
  /** Shows row selection and "Delete selected". */
  canDelete?: boolean;
  /** What deleting is called here: "Delete forever" in a trash. */
  deleteLabel?: string;
  /** What deleting does, in the confirm dialog: "You can restore it from the trash." */
  deleteHint?: string;
  /** What a row is, for messages: "product". */
  noun?: string;
  plural?: string;
  /** Beside the search and filters: an "Add" button. */
  toolbar?: React.ReactNode;
  /** Change it to read the rows again. */
  reloadKey?: number;
}) {
  const [params, setParams] = useSearchParams();
  const searched = params.get("search") ?? "";
  const ordering = params.get("ordering") ?? defaultOrdering;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const from = params.get("created_after") ?? "";
  const to = params.get("created_before") ?? "";

  const [typed, setTyped] = useState(searched);
  // Back or a link changed the search: the box shows it (React's "adjust state on a prop
  // change" pattern, during render, not in an effect).
  const [lastSearched, setLastSearched] = useState(searched);
  if (searched !== lastSearched) {
    setLastSearched(searched);
    setTyped(searched);
  }
  const [rows, setRows] = useState<T[] | null>(null);
  const [pages, setPages] = useState({ page: 1, total: 1, count: 0 });
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState(
    () => new Set(columns.filter((c) => c.hidden).map((c) => c.id)),
  );
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState<T | null>(null);
  const [reloads, setReloads] = useState(0);

  /** Changes the URL's view; any change but the page goes back to page 1. */
  function change(next: Record<string, string>, options: { replace?: boolean } = {}) {
    setParams(
      (now) => {
        const url = new URLSearchParams(now);
        for (const [name, value] of Object.entries(next)) {
          if (value) url.set(name, value);
          else url.delete(name);
        }
        if (!("page" in next)) url.delete("page");
        return url;
      },
      { replace: options.replace ?? false },
    );
  }

  // The search box writes the URL a moment after typing stops, replacing the entry: Back
  // goes to before the search, not through each letter.
  useEffect(() => {
    if (typed === searched) return;
    const timer = setTimeout(() => change({ search: typed }, { replace: true }), 250);
    return () => clearTimeout(timer);
  });

  // The API query: the URL's view, plus the page size. A string, so the effect below runs
  // when the view changes and not on every render.
  const query = new URLSearchParams({ page: String(page), page_size: String(pageSize), ordering });
  if (searched) query.set("search", searched);
  if (dateRange && from) query.set("created_after", from);
  if (dateRange && to) query.set("created_before", to);
  for (const filter of filters) {
    const value = params.get(filter.name);
    if (value) query.set(filter.name, value);
  }
  const queryText = query.toString();

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey and reloads read the rows again.
  useEffect(() => {
    let current = true;
    void api("GET", `${path}?${queryText}`).then((response) => {
      if (!current) return;
      if (!response.ok) {
        setError(
          response.status === 403
            ? `You do not have permission to view ${plural}.`
            : response.status === 422
              ? Object.values(response.data ?? {})
                  .flat()
                  .join(" ")
              : "The list could not be loaded.",
        );
        setRows([]);
        return;
      }
      setError("");
      const meta = response.data?.meta;
      setRows(response.data?.data ?? []);
      setPages({
        page: meta?.page ?? 1,
        total: meta?.total_pages ?? 1,
        count: meta?.total ?? response.data?.data?.length ?? 0,
      });
      setSelected(new Set());
    });
    return () => {
      current = false;
    };
  }, [path, queryText, plural, reloadKey, reloads]);

  const shown = columns.filter((c) => !hidden.has(c.id));
  const sortOf = (field: string) =>
    ordering === field ? "ascending" : ordering === `-${field}` ? "descending" : "none";
  const sortBy = (field: string) => change({ ordering: ordering === field ? `-${field}` : field });

  const allSelected = !!rows?.length && rows.every((row) => selected.has(row.id));
  const someSelected = !allSelected && rows?.some((row) => selected.has(row.id));

  /** Deletes the rows, one request each; says which could not go and why. */
  async function remove(targets: T[]) {
    const failed: string[] = [];
    for (const row of targets) {
      const response = await api("DELETE", `${path}/${row.id}`);
      if (!response.ok) failed.push(response.data?.detail ?? `Could not delete ${noun} ${row.id}.`);
    }
    const done = targets.length - failed.length;
    if (done > 0) toast.success(done === 1 ? `Deleted 1 ${noun}.` : `Deleted ${done} ${plural}.`);
    for (const message of new Set(failed)) toast.error(message);
    setReloads((n) => n + 1);
  }

  const colSpan = shown.length + (canDelete ? 1 : 0) + (actions ? 1 : 0);
  const filtered =
    OWN.some((name) => name !== "ordering" && name !== "page" && params.get(name)) ||
    filters.some((filter) => params.get(filter.name));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        {search && (
          <Field className="w-full sm:w-56">
            <FieldLabel htmlFor={`${path}-search`}>Search</FieldLabel>
            <Input
              id={`${path}-search`}
              type="search"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </Field>
        )}
        {filters.map((filter) => {
          const items = [{ value: "", label: "All" }, ...filter.options];
          return (
            <Field key={filter.name} className="w-full sm:w-44">
              <FieldLabel htmlFor={`${path}-${filter.name}`}>{filter.label}</FieldLabel>
              <Select
                items={items}
                value={params.get(filter.name) ?? ""}
                onValueChange={(value) => change({ [filter.name]: value ?? "" })}
              >
                <SelectTrigger id={`${path}-${filter.name}`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          );
        })}
        {dateRange && (
          <>
            <Field className="w-full sm:w-44">
              <FieldLabel htmlFor={`${path}-from`}>From</FieldLabel>
              <DatePicker
                id={`${path}-from`}
                value={from}
                className="sm:w-44"
                onChange={(value) =>
                  change({ created_after: value }, { replace: value.length < 10 })
                }
              />
            </Field>
            <Field className="w-full sm:w-44">
              <FieldLabel htmlFor={`${path}-to`}>To</FieldLabel>
              <DatePicker
                id={`${path}-to`}
                value={to}
                className="sm:w-44"
                onChange={(value) =>
                  change({ created_before: value }, { replace: value.length < 10 })
                }
              />
            </Field>
          </>
        )}
        {filtered && (
          <Button
            variant="ghost"
            onClick={() => {
              setTyped("");
              change(
                Object.fromEntries([...OWN, ...filters.map((f) => f.name)].map((n) => [n, ""])),
              );
            }}
          >
            Clear filters
          </Button>
        )}
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {canDelete && selected.size > 0 && (
            <Button variant="destructive" onClick={() => setConfirming(true)}>
              <Trash2 />
              {deleteLabel} selected ({selected.size})
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>
              <Columns3 />
              Columns
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Show columns</DropdownMenuLabel>
                {columns.map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column.id}
                    checked={!hidden.has(column.id)}
                    onCheckedChange={(checked) =>
                      setHidden((now) => {
                        const next = new Set(now);
                        if (checked) next.delete(column.id);
                        else next.add(column.id);
                        return next;
                      })
                    }
                  >
                    {column.header}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {toolbar}
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {!error && (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableCaption className="sr-only">{caption}</TableCaption>
            <TableHeader>
              <TableRow>
                {canDelete && (
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Select all rows"
                      checked={allSelected}
                      indeterminate={someSelected}
                      onCheckedChange={(checked) =>
                        setSelected(checked ? new Set(rows?.map((row) => row.id)) : new Set())
                      }
                    />
                  </TableHead>
                )}
                {shown.map((column) => (
                  <TableHead
                    key={column.id}
                    className={column.className}
                    aria-sort={column.sort ? sortOf(column.sort) : undefined}
                  >
                    {column.sort ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        // An end-aligned column's header button sits at the end too.
                        className={
                          column.className?.includes("text-end") ? "-me-2 ms-auto flex" : "-ms-2"
                        }
                        onClick={() => column.sort && sortBy(column.sort)}
                      >
                        {column.header}
                      </Button>
                    ) : (
                      column.header
                    )}
                  </TableHead>
                ))}
                {actions && (
                  <TableHead className="w-12">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows === null &&
                Array.from({ length: 3 }, (_, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: placeholder rows have no id.
                  <TableRow key={index}>
                    <TableCell colSpan={colSpan}>
                      <Skeleton className="h-5 w-full" />
                    </TableCell>
                  </TableRow>
                ))}
              {rows?.length === 0 && (
                <TableRow>
                  <TableCell colSpan={colSpan} className="py-10 text-center text-muted-foreground">
                    No {plural} match.
                  </TableCell>
                </TableRow>
              )}
              {rows?.map((row) => {
                const menu = actions?.(row) ?? [];
                return (
                  <TableRow key={row.id} data-state={selected.has(row.id) ? "selected" : undefined}>
                    {canDelete && (
                      <TableCell>
                        <Checkbox
                          aria-label={`Select row ${row.id}`}
                          checked={selected.has(row.id)}
                          onCheckedChange={(checked) =>
                            setSelected((now) => {
                              const next = new Set(now);
                              if (checked) next.add(row.id);
                              else next.delete(row.id);
                              return next;
                            })
                          }
                        />
                      </TableCell>
                    )}
                    {shown.map((column) => (
                      <TableCell key={column.id} className={column.className}>
                        {column.cell(row)}
                      </TableCell>
                    ))}
                    {actions && (
                      <TableCell>
                        {(menu.length > 0 || canDelete) && (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button variant="ghost" size="icon-sm" aria-label="Actions" />
                              }
                            >
                              <MoreHorizontal />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-44">
                              {menu.map((action) => (
                                <DropdownMenuItem
                                  key={action.label}
                                  variant={action.destructive ? "destructive" : "default"}
                                  onClick={() => action.onSelect(row)}
                                >
                                  {action.icon && <action.icon />}
                                  {action.label}
                                </DropdownMenuItem>
                              ))}
                              {canDelete && (
                                <>
                                  {menu.length > 0 && <DropdownMenuSeparator />}
                                  <DropdownMenuItem
                                    variant="destructive"
                                    onClick={() => setDeleting(row)}
                                  >
                                    <Trash2 />
                                    {deleteLabel}
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
        <Button
          variant="outline"
          size="sm"
          disabled={pages.page <= 1}
          onClick={() => change({ page: pages.page - 1 > 1 ? String(pages.page - 1) : "" })}
        >
          Previous
        </Button>
        <span>
          Page {pages.page} of {Math.max(pages.total, 1)}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={pages.page >= pages.total}
          onClick={() => change({ page: String(pages.page + 1) })}
        >
          Next
        </Button>
        <span className="ms-auto text-muted-foreground">
          {canDelete && selected.size > 0
            ? `${selected.size} selected`
            : rows
              ? `${pages.count} ${pages.count === 1 ? noun : plural}`
              : ""}
        </span>
      </nav>

      <AlertDialog
        open={confirming || deleting !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirming(false);
            setDeleting(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleting
                ? `${deleteLabel} this ${noun}?`
                : `${deleteLabel} ${selected.size} ${selected.size === 1 ? noun : plural}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>{deleteHint}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const targets = deleting
                  ? [deleting]
                  : (rows ?? []).filter((row) => selected.has(row.id));
                setConfirming(false);
                setDeleting(null);
                void remove(targets);
              }}
            >
              {deleteLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
