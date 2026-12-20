import { useState } from "react";
import { useParams } from "react-router";
import { FormAlert } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api } from "@/lib/api";

// The card form a payment provider would embed: the order page shows it in an iframe
// (/app/embed/card-payment/:id), as checkout pages show a provider's form. Native constraint
// validation, as on the signup page; the card type's list opens inside the frame. Once the API
// takes the payment, the frame tells the page around it, which closes the dialog and says so.
// No card details are sent anywhere: the demo API only marks the order paid.

const BRANDS = [
  { value: "visa", label: "Visa" },
  { value: "mastercard", label: "Mastercard" },
  { value: "amex", label: "American Express" },
];

/** The message the frame posts to the page around it once the order is paid. */
export const PAID = "spectarum-demo-order-paid";

export function CardPayment() {
  const { id } = useParams();
  const [alert, setAlert] = useState("");
  const [paying, setPaying] = useState(false);

  async function pay(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAlert("");
    setPaying(true);
    const response = await api("POST", `/orders/${id}/pay`);
    setPaying(false);
    if (!response.ok) {
      setAlert(response.data?.detail ?? "The payment did not go through.");
      return;
    }
    window.parent.postMessage({ type: PAID, order: response.data.data }, location.origin);
  }

  return (
    <main className="bg-background p-4 text-foreground">
      <form onSubmit={pay}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="holder">Cardholder name</FieldLabel>
            <Input id="holder" name="holder" autoComplete="off" required />
          </Field>
          <Field>
            <FieldLabel htmlFor="number">Card number</FieldLabel>
            <Input
              id="number"
              name="number"
              inputMode="numeric"
              autoComplete="off"
              placeholder="1234 1234 1234 1234"
              pattern="\d{16}"
              title="The card's 16 digits"
              required
            />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field>
              <FieldLabel htmlFor="expiry">Expiry</FieldLabel>
              <Input
                id="expiry"
                name="expiry"
                autoComplete="off"
                placeholder="MM/YY"
                pattern="(0[1-9]|1[0-2])/\d{2}"
                title="Month and year, as MM/YY"
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="cvc">Security code</FieldLabel>
              <Input
                id="cvc"
                name="cvc"
                inputMode="numeric"
                autoComplete="off"
                pattern="\d{3,4}"
                title="The 3 or 4 digits on the card"
                required
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="brand">Card type</FieldLabel>
            <Select name="brand" items={BRANDS} required>
              <SelectTrigger id="brand" className="w-full">
                <SelectValue placeholder="Choose a card type" />
              </SelectTrigger>
              <SelectContent>
                {BRANDS.map((brand) => (
                  <SelectItem key={brand.value} value={brand.value}>
                    {brand.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <FormAlert>{alert}</FormAlert>
          <Button type="submit" className="self-start" disabled={paying}>
            Pay now
          </Button>
        </FieldGroup>
      </form>
    </main>
  );
}
