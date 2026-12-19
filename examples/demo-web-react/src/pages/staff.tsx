import { zodResolver } from "@hookform/resolvers/zod";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { MoreHorizontal, Pencil, Trash2, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { z } from "zod";
import { FormAlert, Page } from "@/components/page";
import { PasswordInput } from "@/components/password-input";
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UserAvatar } from "@/components/user-avatar";
import { api, serverErrors, useRequireLogin } from "@/lib/api";

// The staff page: a server-side data table (search, filters, sort headers, pages) built with
// TanStack Table, add and edit in a dialog, delete with a confirm dialog, sonner toasts, and
// buttons shown only with the permission they need.

const PAGE_SIZE = 5;

interface Member {
  id: number;
  name: string;
  email: string;
  role_id: number;
  status: string;
  avatar_url: string | null;
  created_at: string;
}
interface Option {
  value: string;
  label: string;
}
interface Query {
  search: string;
  status: string;
  roleId: string;
  ordering: string;
  page: number;
}

const STATUSES: Option[] = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
];

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, Member>();

export function Staff() {
  const signedIn = useRequireLogin();
  const [can, setCan] = useState<Set<string> | null>(null);
  const [roles, setRoles] = useState<Option[]>([]);
  // The search, filters, sort and page live in the URL, as in the other tables.
  const [params, setParams] = useSearchParams();
  const query: Query = {
    search: params.get("search") ?? "",
    status: params.get("status") ?? "",
    roleId: params.get("role_id") ?? "",
    ordering: params.get("ordering") ?? "id",
    page: Math.max(1, Number(params.get("page")) || 1),
  };
  /** Changes the URL's view; any change but the page goes back to page 1. */
  function change(next: Record<string, string>, replace = false) {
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
      { replace },
    );
  }
  const [typed, setTyped] = useState(query.search);
  const [lastSearched, setLastSearched] = useState(query.search);
  if (query.search !== lastSearched) {
    setLastSearched(query.search);
    setTyped(query.search);
  }
  const [reloads, setReloads] = useState(0);
  const [rows, setRows] = useState<Member[] | null>(null);
  const [pages, setPages] = useState({ page: 1, total: 1 });
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState<Member | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<Member | null>(null);

  // Permissions and roles first.
  useEffect(() => {
    if (!signedIn) return;
    void (async () => {
      const me = await api("GET", "/auth/me");
      const permissions = new Set<string>(me.data?.data?.permissions ?? []);
      if (permissions.has("roles.view")) {
        const response = await api("GET", "/roles?page_size=100");
        setRoles(
          (response.data?.data ?? []).map((role: { id: number; name: string }) => ({
            value: String(role.id),
            label: role.name,
          })),
        );
      }
      setCan(permissions);
      // A real API takes a moment: the table (headers too) shows only once its rows arrive, so
      // tests must not read it straight after the page loads.
      setTimeout(() => setReady(true), 400);
    })();
  }, [signedIn]);

  // The search box waits for typing to pause, then replaces the URL's search.
  useEffect(() => {
    if (typed === query.search) return;
    const timer = setTimeout(() => change({ search: typed }, true), 250);
    return () => clearTimeout(timer);
  });

  // The API query as a string: the effect reads the rows when it changes.
  const apiQuery = new URLSearchParams({
    page: String(query.page),
    page_size: String(PAGE_SIZE),
    ordering: query.ordering,
  });
  if (query.search) apiQuery.set("search", query.search);
  if (query.status) apiQuery.set("status", query.status);
  if (query.roleId) apiQuery.set("role_id", query.roleId);
  const apiQueryText = apiQuery.toString();
  const canView = !!can?.has("staff.view");

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloads reads the rows again.
  useEffect(() => {
    if (!ready || !canView) return;
    let current = true;
    void api("GET", `/staff?${apiQueryText}`).then((response) => {
      if (!current) return;
      const meta = response.data?.meta ?? { page: 1, total_pages: 1 };
      setRows(response.data?.data ?? []);
      setPages({ page: meta.page, total: meta.total_pages });
    });
    return () => {
      current = false;
    };
  }, [ready, canView, apiQueryText, reloads]);
  const load = () => setReloads((n) => n + 1);

  const roleName = new Map(roles.map((r) => [Number(r.value), r.label]));

  const columns = helper.columns([
    helper.group({
      id: "member",
      header: "Member",
      columns: helper.columns([
        helper.accessor("name", {
          header: "Name",
          // The picture has no text (no initials): the cell's text is the name alone.
          cell: (info) => (
            <span className="flex items-center gap-2">
              {info.row.original.avatar_url ? (
                <img
                  src={info.row.original.avatar_url}
                  alt=""
                  className="size-7 rounded-full border object-cover"
                />
              ) : (
                <span className="flex size-7 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <UserRound className="size-3.5" aria-hidden="true" />
                </span>
              )}
              <Link
                to={`/staff/${info.row.original.id}`}
                className="underline-offset-4 hover:underline"
              >
                {info.getValue()}
              </Link>
            </span>
          ),
        }),
        helper.accessor("email", { header: "Email" }),
      ]),
    }),
    helper.group({
      id: "access",
      header: "Access",
      columns: helper.columns([
        helper.accessor("role_id", {
          header: "Role",
          cell: (info) => roleName.get(info.getValue()) ?? "—",
        }),
        helper.accessor("status", {
          header: "Status",
          cell: (info) => (info.getValue() === "active" ? "Active" : "Suspended"),
        }),
      ]),
    }),
    helper.group({
      id: "other",
      header: "",
      columns: helper.columns([
        helper.accessor("created_at", {
          header: "Created",
          cell: (info) => info.getValue().slice(0, 10),
        }),
        helper.display({
          id: "actions",
          header: () => <span className="sr-only">Actions</span>,
          // Edit and Delete in a menu, shown only with a permission for at least one of them.
          cell: (info) =>
            (can?.has("staff.change") || can?.has("staff.delete")) && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant="ghost" size="icon-sm" aria-label="Actions" />}
                >
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-36">
                  {can?.has("staff.change") && (
                    <DropdownMenuItem onClick={() => setEditing(info.row.original)}>
                      <Pencil />
                      Edit
                    </DropdownMenuItem>
                  )}
                  {can?.has("staff.change") && can?.has("staff.delete") && (
                    <DropdownMenuSeparator />
                  )}
                  {can?.has("staff.delete") && (
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setDeleting(info.row.original)}
                    >
                      <Trash2 />
                      Delete
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            ),
        }),
      ]),
    }),
  ]);
  const data = rows ?? [];
  const table = useTable({ features, columns, data, getRowId: (row) => String(row.id) });

  /** A header's first click sorts up, the next down, and so on. */
  const sorts = { name: "name", email: "email", created_at: "created_at" } as Record<
    string,
    string
  >;
  const sortOf = (field: string) =>
    query.ordering === field ? "ascending" : query.ordering === `-${field}` ? "descending" : "none";
  const sortBy = (field: string) =>
    change({ ordering: query.ordering === field ? `-${field}` : field });

  async function remove() {
    const member = deleting;
    setDeleting(null);
    if (!member) return;
    const response = await api("DELETE", `/staff/${member.id}`);
    if (response.ok) toast.success("Staff member deleted.");
    else toast.error("Could not delete the staff member.");
    load();
  }

  if (can && !can.has("staff.view")) {
    return (
      <Page title="Staff" wide>
        <p role="alert" className="text-sm text-destructive">
          You do not have permission to view staff.
        </p>
      </Page>
    );
  }

  return (
    <Page title="Staff" wide>
      {can && (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field className="w-56">
              <FieldLabel htmlFor="search">Search</FieldLabel>
              <Input
                id="search"
                type="search"
                autoComplete="off"
                value={typed}
                onChange={(event) => setTyped(event.target.value.trim())}
              />
            </Field>
            <FilterSelect
              id="status-filter"
              label="Status"
              options={STATUSES}
              value={query.status}
              onChange={(status) => change({ status })}
            />
            <FilterSelect
              id="role-filter"
              label="Role"
              options={[{ value: "", label: "All" }, ...roles]}
              value={query.roleId}
              onChange={(roleId) => change({ role_id: roleId })}
            />
            {can.has("staff.add") && (
              <Button className="ms-auto" onClick={() => setEditing(null)}>
                Add staff
              </Button>
            )}
          </div>

          {/* Shown once its first rows have loaded, as many apps do: headers appear late too. */}
          {rows && (
            <div className="rounded-lg border">
              <Table aria-labelledby="staff-caption">
                <TableCaption id="staff-caption" className="sr-only">
                  Staff members
                </TableCaption>
                <TableHeader>
                  {table.getHeaderGroups().map((group) => (
                    <TableRow key={group.id}>
                      {group.headers.map((header) => {
                        const field = sorts[header.column.id];
                        const isGroup = header.subHeaders.length > 0;
                        return (
                          <TableHead
                            key={header.id}
                            colSpan={header.colSpan}
                            scope={isGroup ? "colgroup" : "col"}
                            aria-sort={field ? sortOf(field) : undefined}
                          >
                            {header.isPlaceholder ? null : field ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="-ms-2"
                                onClick={() => sortBy(field)}
                              >
                                <table.FlexRender header={header} />
                              </Button>
                            ) : (
                              <table.FlexRender header={header} />
                            )}
                          </TableHead>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableHeader>
                <TableBody>
                  {table.getRowModel().rows.map((row) => (
                    <TableRow key={row.id}>
                      {row.getAllCells().map((cell) => (
                        <TableCell key={cell.id}>
                          <table.FlexRender cell={cell} />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {rows?.length === 0 && (
            <p className="text-sm text-muted-foreground">No staff members match.</p>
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
              Page {pages.page} of {pages.total}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={pages.page >= pages.total}
              onClick={() => change({ page: String(pages.page + 1) })}
            >
              Next
            </Button>
          </nav>
        </section>
      )}

      <MemberDialog
        member={editing}
        roles={roles}
        onClose={() => setEditing(undefined)}
        onSaved={(added) => {
          setEditing(undefined);
          toast.success(added ? "Staff member added." : "Staff member updated.");
          load();
        }}
      />

      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete staff member</AlertDialogTitle>
            <AlertDialogDescription>
              Delete {deleting?.name}? This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction variant="destructive" onClick={remove}>
              Delete
            </AlertDialogAction>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}

function FilterSelect(props: {
  id: string;
  label: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field className="w-44">
      <FieldLabel htmlFor={props.id}>{props.label}</FieldLabel>
      <Select
        items={props.options}
        value={props.value}
        onValueChange={(value) => props.onChange(String(value ?? ""))}
      >
        <SelectTrigger id={props.id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {props.options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

const profile = z.object({
  name: z.string().trim().min(1, "Enter a name."),
  email: z.string().trim().min(1, "Enter an email address."),
  role: z.string().min(1, "Choose a role."),
  password: z.string(),
});
const newMember = profile.extend({ password: z.string().min(8, "Use at least 8 characters.") });
type Profile = z.infer<typeof profile>;
type Name = keyof Profile;

/** Adds a member (`member` null) or edits one; closed while `member` is undefined. */
function MemberDialog({
  member,
  roles,
  onClose,
  onSaved,
}: {
  member: Member | null | undefined;
  roles: Option[];
  onClose: () => void;
  onSaved: (added: boolean) => void;
}) {
  const adding = member === null;
  const [alert, setAlert] = useState("");
  const [avatar, setAvatar] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState("");

  useEffect(() => {
    if (!avatar) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(avatar);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [avatar]);
  const form = useForm<Profile>({
    resolver: zodResolver(adding ? newMember : profile),
    defaultValues: { name: "", email: "", role: "", password: "" },
  });

  useEffect(() => {
    if (member === undefined) return;
    setAlert("");
    setAvatar(null);
    setAvatarError("");
    form.reset({
      name: member?.name ?? "",
      email: member?.email ?? "",
      role: member ? String(member.role_id) : "",
      password: "",
    });
  }, [member, form]);

  /** The fields and the picture in one multipart body, so the member and picture save together. */
  function multipart(fields: Record<string, string | number>, file: File): FormData {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.append(key, String(value));
    data.append("avatar", file);
    return data;
  }

  async function save(values: Profile) {
    setAlert("");
    setAvatarError("");
    const body = {
      name: values.name,
      email: values.email,
      role_id: Number(values.role),
      // A password is set when adding; changing it later is an action of its own.
      ...(adding && { password: values.password }),
    };
    const response = member
      ? await api("PUT", `/staff/${member.id}`, body)
      : await api("POST", "/staff", avatar ? multipart(body, avatar) : body);
    if (!response.ok) {
      const errors = serverErrors(response.data, ["name", "email", "role", "password", "avatar"], {
        role_id: "role",
      });
      for (const [name, message] of errors.fields) {
        if (name === "avatar") setAvatarError(message);
        else form.setError(name as Name, { message });
      }
      setAlert(errors.rest);
      return;
    }
    onSaved(adding);
  }

  const text = (name: "name" | "email" | "password", label: string, type = "text") => (
    <Controller
      name={name}
      control={form.control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={name}>{label}</FieldLabel>
          {type === "password" ? (
            <PasswordInput
              {...field}
              id={name}
              autoComplete="new-password"
              aria-invalid={fieldState.invalid}
            />
          ) : (
            <Input
              {...field}
              id={name}
              type={type}
              autoComplete="off"
              aria-invalid={fieldState.invalid}
            />
          )}
          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
        </Field>
      )}
    />
  );

  return (
    <Dialog open={member !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={form.handleSubmit(save)} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{adding ? "Add staff member" : "Edit staff member"}</DialogTitle>
          </DialogHeader>
          <FormAlert>{alert}</FormAlert>
          <FieldGroup>
            {text("name", "Name")}
            {text("email", "Email", "email")}
            <Controller
              name="role"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="role">Role</FieldLabel>
                  <Select
                    items={roles}
                    value={field.value === "" ? null : field.value}
                    onValueChange={(value) => field.onChange(value ?? "")}
                  >
                    <SelectTrigger id="role" className="w-full" aria-invalid={fieldState.invalid}>
                      <SelectValue placeholder="Choose a role" />
                    </SelectTrigger>
                    <SelectContent>
                      {roles.map((role) => (
                        <SelectItem key={role.value} value={role.value}>
                          {role.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
            {adding && text("password", "Password", "password")}
            {adding && (
              <Field data-invalid={avatarError !== ""}>
                <FieldLabel htmlFor="avatar">Picture (optional)</FieldLabel>
                <div className="flex items-center gap-3">
                  <UserAvatar name={form.watch("name") || "?"} src={preview} />
                  <Input
                    id="avatar"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    aria-invalid={avatarError !== ""}
                    onChange={(event) => {
                      setAvatar(event.target.files?.[0] ?? null);
                      setAvatarError("");
                    }}
                  />
                </div>
                {avatarError && <FieldError>{avatarError}</FieldError>}
              </Field>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button type="submit">Save</Button>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
