import { Ban, CircleCheck, ImageUp, KeyRound, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { ActivityFeed } from "@/components/activity-feed";
import { Page } from "@/components/page";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { UserAvatar } from "@/components/user-avatar";
import { api, serverErrors, useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";

// One staff member's detail page, read from the API's detail response, with the staff actions
// the API has, each behind its own permission: change the password, assign a role, suspend or
// activate, and upload a profile picture.

interface Member {
  id: number;
  name: string;
  email: string;
  role?: { id: number; name: string } | null;
  status: "active" | "suspended";
  avatar_url: string | null;
  created_at: string;
}

type Action = "password" | "role" | "status" | "avatar" | null;

export function StaffDetail() {
  const signedIn = useRequireLogin();
  const { id } = useParams();
  const { me, can } = useMe();
  const [member, setMember] = useState<Member | null>(null);
  const [denied, setDenied] = useState("");
  const [open, setOpen] = useState<Action>(null);

  useEffect(() => {
    if (!signedIn) return;
    void api("GET", `/staff/${id}`).then((response) => {
      if (response.ok) setMember(response.data.data);
      else
        setDenied(
          response.status === 403
            ? "You do not have permission to view staff."
            : "This staff member does not exist.",
        );
    });
  }, [signedIn, id]);

  /** After an action: the member as the API now has them, and a toast. */
  function done(updated: Member | null, message: string) {
    if (updated) setMember(updated);
    setOpen(null);
    toast.success(message);
  }

  const rows: [string, string][] = member
    ? [
        ["Name", member.name],
        ["Email", member.email],
        ["Role", member.role?.name ?? "—"],
        ["Status", member.status === "active" ? "Active" : "Suspended"],
        ["Created", member.created_at.slice(0, 10)],
      ]
    : [];
  const self = member?.id === me?.id;

  return (
    // The heading is the name alone: the detail spec reads it.
    <Page title="Staff member" heading={member?.name ?? "Staff member"}>
      <Link to="/staff" className="-order-1 text-sm underline underline-offset-4">
        All staff
      </Link>
      {denied && (
        <p role="alert" className="text-sm text-destructive">
          {denied}
        </p>
      )}
      {member && (
        <>
          <div className="flex items-center gap-3">
            <UserAvatar name={member.name} src={member.avatar_url} size="lg" className="size-14!" />
            <div className="flex flex-col gap-1">
              <span className="text-sm text-muted-foreground">{member.email}</span>
              <Badge variant={member.status === "active" ? "success" : "destructive"}>
                {member.status === "active" ? "Active" : "Suspended"}
              </Badge>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {can("staff.change_password") && (
              <Button variant="outline" onClick={() => setOpen("password")}>
                <KeyRound />
                Change password
              </Button>
            )}
            {can("staff.assign_role", "roles.view") && (
              <Button variant="outline" onClick={() => setOpen("role")}>
                <ShieldCheck />
                Assign role
              </Button>
            )}
            {can("staff.change_status") && !self && (
              <Button variant="outline" onClick={() => setOpen("status")}>
                {member.status === "active" ? <Ban /> : <CircleCheck />}
                {member.status === "active" ? "Suspend" : "Activate"}
              </Button>
            )}
            {can("staff.change") && (
              <Button variant="outline" onClick={() => setOpen("avatar")}>
                <ImageUp />
                Upload picture
              </Button>
            )}
          </div>
          <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
            {rows.map(([term, value]) => (
              <div key={term} className="contents">
                <dt className="text-muted-foreground">{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>

          {can("activity.view") && (
            <section className="flex flex-col gap-2">
              <h2 className="font-heading font-semibold">Their recent changes</h2>
              <ActivityFeed actorId={member.id} limit={5} />
            </section>
          )}

          <PasswordDialog
            member={member}
            open={open === "password"}
            onClose={() => setOpen(null)}
            onDone={done}
          />
          <RoleDialog
            member={member}
            open={open === "role"}
            onClose={() => setOpen(null)}
            onDone={done}
          />
          <StatusDialog
            member={member}
            open={open === "status"}
            onClose={() => setOpen(null)}
            onDone={done}
          />
          <AvatarDialog
            member={member}
            open={open === "avatar"}
            onClose={() => setOpen(null)}
            onDone={done}
          />
        </>
      )}
    </Page>
  );
}

interface ActionProps {
  member: Member;
  open: boolean;
  onClose: () => void;
  onDone: (member: Member | null, message: string) => void;
}

function PasswordDialog({ member, open, onClose, onDone }: ActionProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setPassword("");
      setError("");
    }
  }, [open]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const response = await api("POST", `/staff/${member.id}/change-password`, { password });
    if (!response.ok) {
      const found = serverErrors(response.data, ["password"]);
      setError(found.fields[0]?.[1] ?? found.rest);
      return;
    }
    onDone(response.data.data, `Password changed. ${member.name} was signed out everywhere.`);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form onSubmit={save} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Change password</DialogTitle>
            <DialogDescription>
              {member.name} is signed out everywhere and signs in with the new password.
            </DialogDescription>
          </DialogHeader>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="new-password">New password</FieldLabel>
            <PasswordInput
              id="new-password"
              value={password}
              autoComplete="new-password"
              aria-invalid={!!error}
              onChange={(event) => setPassword(event.target.value)}
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="submit">Change password</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RoleDialog({ member, open, onClose, onDone }: ActionProps) {
  const [roles, setRoles] = useState<{ value: string; label: string }[]>([]);
  const [role, setRole] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setRole(member.role ? String(member.role.id) : "");
    setError("");
    void api("GET", "/roles").then((response) => {
      if (response.ok) {
        setRoles(
          response.data.data.map((r: { id: number; name: string }) => ({
            value: String(r.id),
            label: r.name,
          })),
        );
      }
    });
  }, [open, member]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const response = await api("POST", `/staff/${member.id}/assign-role`, {
      role_id: role === "" ? null : Number(role),
    });
    if (!response.ok) {
      const found = serverErrors(response.data, ["role_id"]);
      setError(found.fields[0]?.[1] ?? found.rest);
      return;
    }
    onDone(response.data.data, `${member.name} is now ${response.data.data.role?.name ?? "—"}.`);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form onSubmit={save} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Assign role</DialogTitle>
            <DialogDescription>
              The role decides what {member.name} can see and do.
            </DialogDescription>
          </DialogHeader>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="assign-role">Role</FieldLabel>
            <Select items={roles} value={role || null} onValueChange={(v) => setRole(v ?? "")}>
              <SelectTrigger id="assign-role" className="w-full" aria-invalid={!!error}>
                <SelectValue placeholder="Choose a role" />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="submit">Assign role</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StatusDialog({ member, open, onClose, onDone }: ActionProps) {
  const suspend = member.status === "active";

  async function save() {
    const response = await api("POST", `/staff/${member.id}/change-status`, {
      status: suspend ? "suspended" : "active",
    });
    if (!response.ok) {
      onClose();
      toast.error(response.data?.detail ?? "The status could not be changed.");
      return;
    }
    onDone(response.data.data, `${member.name} is ${suspend ? "suspended" : "active again"}.`);
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {suspend ? `Suspend ${member.name}?` : `Activate ${member.name}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {suspend
              ? "They are signed out at once and cannot sign in until activated again."
              : "They can sign in again with their password."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={suspend ? "destructive" : "default"} onClick={save}>
            {suspend ? "Suspend" : "Activate"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function AvatarDialog({ member, open, onClose, onDone }: ActionProps) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setFile(null);
      setError("");
    }
  }, [open]);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!file) {
      setError("Choose a picture.");
      return;
    }
    const body = new FormData();
    body.append("avatar", file);
    const response = await api("POST", `/staff/${member.id}/avatar`, body);
    if (!response.ok) {
      const found = serverErrors(response.data, ["avatar"]);
      setError(found.fields[0]?.[1] ?? found.rest);
      return;
    }
    onDone(response.data.data, `${member.name}'s picture updated.`);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form onSubmit={save} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Upload picture</DialogTitle>
            <DialogDescription>PNG, JPEG or WebP, up to 1 MB.</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-4">
            <UserAvatar
              name={member.name}
              src={preview ?? member.avatar_url}
              size="lg"
              className="size-14!"
            />
            <Field data-invalid={!!error}>
              <FieldLabel htmlFor="staff-avatar">Picture</FieldLabel>
              <Input
                id="staff-avatar"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-invalid={!!error}
                onChange={(event) => {
                  setError("");
                  setFile(event.target.files?.[0] ?? null);
                }}
              />
              {error && <FieldError>{error}</FieldError>}
            </Field>
          </div>
          <DialogFooter>
            <Button type="submit">Upload</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
