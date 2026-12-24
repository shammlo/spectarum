import { Ban, CreditCard, Trash2, Undo2, WalletCards } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { Page } from "@/components/page";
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
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api, flatErrors, useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";
import { PAID } from "@/pages/card-payment";
import type { Customer } from "@/pages/customers";
import { ORDER_STATUS, type Order, type OrderStep, PLACED, runStep } from "@/pages/orders";
import { money } from "@/pages/products";

// One order (/app/orders/:id): its lines and address, its next steps (pay, cancel, refund),
// delete, and its notes: the API's nested resource, /orders/:id/notes. "Pay by card" opens the
// card form in an iframe, as a payment provider's form is embedded (pages/card-payment.tsx).

interface Note {
  id: number;
  text: string;
  created_at: string;
}

const COUNTRY: Record<string, string> = { IQ: "Iraq", DE: "Germany", US: "United States" };

export function OrderDetail() {
  const signedIn = useRequireLogin();
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useMe();
  const [order, setOrder] = useState<Order | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [names, setNames] = useState<Map<number, string>>(new Map());
  const [notes, setNotes] = useState<Note[]>([]);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const [denied, setDenied] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [paying, setPaying] = useState(false);

  // The card form's frame says when the payment went through.
  useEffect(() => {
    function paid(event: MessageEvent) {
      if (event.origin !== location.origin || event.data?.type !== PAID) return;
      const updated: Order = event.data.order;
      setPaying(false);
      setOrder(updated);
      toast.success(`Order #${updated.id} paid.`);
    }
    window.addEventListener("message", paid);
    return () => window.removeEventListener("message", paid);
  }, []);

  async function loadNotes() {
    const response = await api("GET", `/orders/${id}/notes`);
    if (response.ok) setNotes(response.data.data);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: loadNotes reads `id`, listed.
  useEffect(() => {
    if (!signedIn) return;
    void api("GET", `/orders/${id}`).then(async (response) => {
      if (response.ok) {
        const found: Order = response.data.data;
        setOrder(found);
        if (found.customer_id !== null) {
          const customer = await api("GET", `/customers/${found.customer_id}`);
          if (customer.ok) setCustomer(customer.data.data);
        }
      } else
        setDenied(
          response.status === 403
            ? "You do not have permission to view orders."
            : "This order does not exist.",
        );
    });
    void api("GET", "/products/all").then((response) => {
      if (response.ok) {
        setNames(new Map(response.data.map((p: { id: number; name: string }) => [p.id, p.name])));
      }
    });
    void loadNotes();
  }, [signedIn, id]);

  const count = order?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;

  async function step(name: OrderStep) {
    if (!order) return;
    const updated = await runStep(order, name);
    if (updated) setOrder(updated);
  }

  async function remove() {
    setDeleting(false);
    const response = await api("DELETE", `/orders/${id}`);
    if (!response.ok) {
      toast.error(response.data?.detail ?? "The order could not be deleted.");
      return;
    }
    toast.success(`Order #${id} deleted.`);
    void navigate("/orders");
  }

  async function addNote(event: React.FormEvent) {
    event.preventDefault();
    setNoteError("");
    const response = await api("POST", `/orders/${id}/notes`, { text: note });
    if (!response.ok) {
      const found = flatErrors(response.data);
      setNoteError(found.text ?? response.data?.detail ?? "The note could not be added.");
      return;
    }
    setNote("");
    await loadNotes();
  }

  async function removeNote(noteId: number) {
    const response = await api("DELETE", `/orders/${id}/notes/${noteId}`);
    if (response.ok) await loadNotes();
    else toast.error(response.data?.detail ?? "The note could not be deleted.");
  }

  return (
    <Page
      title={order ? `Order #${order.id}` : "Order"}
      heading={order ? `Order #${order.id}` : "Order"}
      wide
    >
      <Link to="/orders" className="-order-1 text-sm underline underline-offset-4">
        All orders
      </Link>
      {denied && (
        <p role="alert" className="text-sm text-destructive">
          {denied}
        </p>
      )}
      {order && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={ORDER_STATUS[order.status].variant}>
              {ORDER_STATUS[order.status].label}
            </Badge>
            <span className="text-sm text-muted-foreground">
              Placed {order.created_at.slice(0, 10)} {PLACED[order.placed_from]} · {count}{" "}
              {count === 1 ? "item" : "items"}
            </span>
            <div className="ms-auto flex flex-wrap gap-2">
              {can("orders.change") && order.status === "pending" && (
                <>
                  <Button onClick={() => step("pay")}>
                    <CreditCard />
                    Pay
                  </Button>
                  <Button variant="outline" onClick={() => setPaying(true)}>
                    <WalletCards />
                    Pay by card
                  </Button>
                  <Button variant="outline" onClick={() => step("cancel")}>
                    <Ban />
                    Cancel order
                  </Button>
                </>
              )}
              {can("orders.change") && order.status === "paid" && (
                <Button variant="outline" onClick={() => step("refund")}>
                  <Undo2 />
                  Refund
                </Button>
              )}
              {can("orders.delete") && (
                <Button variant="destructive" onClick={() => setDeleting(true)}>
                  <Trash2 />
                  Delete
                </Button>
              )}
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-end">Unit price</TableHead>
                    <TableHead className="text-end">Quantity</TableHead>
                    <TableHead className="text-end">Line total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.items.map((item) => (
                    <TableRow key={item.product_id}>
                      <TableCell>
                        {names.get(item.product_id) ?? `Product ${item.product_id}`}
                      </TableCell>
                      <TableCell className="text-end">{money(item.unit_price)}</TableCell>
                      <TableCell className="text-end">{item.quantity}</TableCell>
                      <TableCell className="text-end">
                        {money(item.unit_price * item.quantity)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={3}>Total</TableCell>
                    <TableCell className="text-end font-semibold">{money(order.total)}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
            <section className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
              <h2 className="font-heading font-semibold">Customer</h2>
              {customer ? (
                <p className="text-muted-foreground">
                  {can("orders.view") ? (
                    <Link
                      to={`/orders?customer_id=${customer.id}`}
                      className="font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      {customer.name}
                    </Link>
                  ) : (
                    customer.name
                  )}
                  <br />
                  {customer.email}
                </p>
              ) : (
                <p className="text-muted-foreground">
                  {order.customer_id === null
                    ? "Walk-in: no customer."
                    : `Customer #${order.customer_id}`}
                </p>
              )}
              <h2 className="mt-2 font-heading font-semibold">Shipping</h2>
              {order.shipping_address ? (
                <address className="text-muted-foreground not-italic">
                  {order.shipping_address.line1}
                  <br />
                  {order.shipping_address.postal_code} {order.shipping_address.city}
                  <br />
                  {COUNTRY[order.shipping_address.country] ?? order.shipping_address.country}
                </address>
              ) : (
                <p className="text-muted-foreground">Picked up: no address.</p>
              )}
            </section>
          </div>

          <section className="flex flex-col gap-3">
            <h2 className="font-heading font-semibold">Notes</h2>
            {notes.length === 0 && <p className="text-sm text-muted-foreground">No notes yet.</p>}
            <ul className="flex flex-col gap-2">
              {notes.map((n) => (
                <li key={n.id} className="flex items-start gap-3 rounded-lg border p-3 text-sm">
                  <p className="flex-1 whitespace-pre-wrap">{n.text}</p>
                  <span className="text-xs text-muted-foreground">{n.created_at.slice(0, 10)}</span>
                  {can("orders.change") && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete note ${n.id}`}
                      onClick={() => removeNote(n.id)}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {can("orders.change") && (
              <form onSubmit={addNote} noValidate className="flex flex-col gap-2">
                <Field data-invalid={!!noteError}>
                  <FieldLabel htmlFor="note">Add a note</FieldLabel>
                  <Textarea
                    id="note"
                    rows={2}
                    value={note}
                    aria-invalid={!!noteError}
                    onChange={(event) => setNote(event.target.value)}
                  />
                  {noteError && <FieldError>{noteError}</FieldError>}
                </Field>
                <Button type="submit" variant="outline" className="self-start">
                  Add note
                </Button>
              </form>
            )}
          </section>

          <Dialog open={paying} onOpenChange={setPaying}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Pay by card</DialogTitle>
                <DialogDescription>
                  The card form is the payment provider's, in a frame of its own.
                </DialogDescription>
              </DialogHeader>
              <iframe
                title="Card payment"
                src={`/app/embed/card-payment/${order.id}`}
                className="h-[26rem] w-full rounded-lg border"
              />
            </DialogContent>
          </Dialog>
          <AlertDialog open={deleting} onOpenChange={setDeleting}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete order #{order.id}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Its notes go with it. A paid order cannot be deleted: refund it first.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={remove}>
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </Page>
  );
}
