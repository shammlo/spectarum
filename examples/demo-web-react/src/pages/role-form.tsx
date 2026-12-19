import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { FormAlert, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, serverErrors, useRequireLogin } from "@/lib/api";
import { label } from "@/pages/roles";

// Adds a role (/app/roles/new) or edits one (/app/roles/:id/edit): a name and a grid of
// permission checkboxes, one row per area, with a checkbox to grant a whole row and one to
// grant everything.

const ORDER = ["view", "add", "change", "delete"];

export function RoleForm() {
  const signedIn = useRequireLogin();
  const { id } = useParams();
  const navigate = useNavigate();
  const [codes, setCodes] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [granted, setGranted] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<{ name?: string; permissions?: string }>({});
  const [alert, setAlert] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!signedIn) return;
    void api("GET", "/permissions").then((response) => {
      if (response.ok) setCodes(response.data.data.map((p: { codename: string }) => p.codename));
    });
    if (!id) return;
    void api("GET", `/roles/${id}`).then((response) => {
      if (!response.ok) {
        setAlert("This role could not be loaded.");
        return;
      }
      setName(response.data.data.name);
      setGranted(new Set(response.data.data.permissions));
    });
  }, [signedIn, id]);

  /** The codes by area, CRUD first in their usual order, then the area's own actions. */
  const byArea = new Map<string, string[]>();
  for (const code of codes) {
    const area = code.split(".")[0] ?? code;
    byArea.set(area, [...(byArea.get(area) ?? []), code]);
  }
  const rank = (code: string) => {
    const index = ORDER.indexOf(code.split(".")[1] ?? "");
    return index === -1 ? ORDER.length : index;
  };
  const areas = [...byArea].map(([area, list]) => ({
    area,
    codes: list.sort((a, b) => rank(a) - rank(b)),
  }));

  const toggle = (list: string[], on: boolean) =>
    setGranted((now) => {
      const next = new Set(now);
      for (const code of list) {
        if (on) next.add(code);
        else next.delete(code);
      }
      return next;
    });

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setErrors({});
    setAlert("");
    if (name.trim() === "") {
      setErrors({ name: "Enter a name." });
      return;
    }
    setBusy(true);
    const body = { name: name.trim(), permissions: [...granted] };
    const response = id
      ? await api("PUT", `/roles/${id}`, body)
      : await api("POST", "/roles", body);
    setBusy(false);
    if (!response.ok) {
      const found = serverErrors(response.data, ["name", "permissions"]);
      setErrors(Object.fromEntries(found.fields));
      setAlert(found.rest);
      return;
    }
    toast.success(`Role "${response.data.data.name}" ${id ? "updated" : "added"}.`);
    void navigate("/roles");
  }

  const all = granted.size > 0 && granted.size === codes.length;

  return (
    <Page title={id ? "Edit role" : "New role"} wide>
      <Link to="/roles" className="-order-1 text-sm underline underline-offset-4">
        All roles
      </Link>
      <form onSubmit={save} noValidate>
        <FieldGroup>
          <Field data-invalid={!!errors.name} className="max-w-sm">
            <FieldLabel htmlFor="role-name">Name</FieldLabel>
            <Input
              id="role-name"
              value={name}
              aria-invalid={!!errors.name}
              onChange={(event) => setName(event.target.value)}
            />
            {errors.name && <FieldError>{errors.name}</FieldError>}
          </Field>

          {/* The legend sits in a row beside "Grant everything", so it names the fieldset by id. */}
          <FieldSet data-invalid={!!errors.permissions} aria-labelledby="permissions-legend">
            <div className="flex items-center justify-between gap-4">
              <FieldLegend variant="label" id="permissions-legend">
                Permissions
              </FieldLegend>
              <Field orientation="horizontal" className="w-auto">
                <Checkbox
                  id="grant-all"
                  checked={all}
                  indeterminate={!all && granted.size > 0}
                  onCheckedChange={(checked) => toggle(codes, !!checked)}
                />
                <FieldLabel htmlFor="grant-all" className="font-normal">
                  Grant everything ({granted.size} of {codes.length})
                </FieldLabel>
              </Field>
            </div>
            <div className="divide-y rounded-lg border">
              {areas.map(({ area, codes: list }) => {
                const on = list.filter((code) => granted.has(code)).length;
                return (
                  <div
                    key={area}
                    className="grid gap-3 p-3 sm:grid-cols-[12rem_1fr] sm:items-center"
                  >
                    <Field orientation="horizontal">
                      <Checkbox
                        id={`area-${area}`}
                        checked={on === list.length}
                        indeterminate={on > 0 && on < list.length}
                        onCheckedChange={(checked) => toggle(list, !!checked)}
                      />
                      <FieldLabel htmlFor={`area-${area}`}>{label(area)}</FieldLabel>
                    </Field>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                      {list.map((code) => (
                        <Field key={code} orientation="horizontal" className="w-auto">
                          <Checkbox
                            id={`perm-${code}`}
                            checked={granted.has(code)}
                            onCheckedChange={(checked) => toggle([code], !!checked)}
                          />
                          <FieldLabel htmlFor={`perm-${code}`} className="font-normal">
                            {/* Named in full ("Products: view"): every area has a "view". */}
                            <span className="sr-only">{label(area)}: </span>
                            {(code.split(".")[1] ?? code).replaceAll("_", " ")}
                          </FieldLabel>
                        </Field>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            {errors.permissions && <FieldError>{errors.permissions}</FieldError>}
          </FieldSet>

          <FormAlert>{alert}</FormAlert>
          <Button type="submit" className="self-start" disabled={busy}>
            {id ? "Save role" : "Add role"}
          </Button>
        </FieldGroup>
      </form>
    </Page>
  );
}
