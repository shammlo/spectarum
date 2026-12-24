import { useState } from "react";
import { Text, View } from "react-native";
import { money, type Order, placeOrder } from "./api";
import type { Line } from "./ShopScreen";
import { Button, Field, missing, Problem, Select, styles, useSubmit } from "./ui";

const COUNTRIES: Readonly<Record<string, string>> = {
  Germany: "DE",
  Iraq: "IQ",
  "United States": "US",
};

/** What was picked, how many of each. */
export type Basket = readonly (Line & { readonly quantity: number })[];

/** The basket, and where to send it. The API checks the address too, and prices the order. */
export function BasketScreen(props: {
  basket: Basket;
  signedIn: boolean;
  onSignIn(): void;
  onRemove(id: number): void;
  onPlaced(): void;
}) {
  const { basket } = props;
  const [address, setAddress] = useState({ line1: "", city: "", postal_code: "", country: "" });
  const [placed, setPlaced] = useState<Order>();
  const { errors, problem, busy, submit, clear } = useSubmit();
  const set = (key: keyof typeof address) => (value: string) =>
    setAddress((now) => ({ ...now, [key]: value }));

  if (placed) {
    return (
      <Text testID="success" style={styles.success}>
        Order #{placed.id} placed
      </Text>
    );
  }
  if (basket.length === 0) return <Text style={styles.empty}>Your basket is empty</Text>;

  // The API also checks the products: what it says of them has no field here to stand under.
  const refused = Object.keys(errors).some((key) => !(key in address))
    ? "Something in your basket is no longer on sale."
    : undefined;
  const total = basket.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const place = () =>
    submit(
      {
        ...missing(address, {
          line1: "Enter your street address",
          city: "Enter your city",
          postal_code: "Enter your postal code",
          country: "Choose a country",
        }),
        ...(address.postal_code !== "" && !/^\d{5}$/.test(address.postal_code)
          ? { postal_code: "Use 5 digits" }
          : {}),
      },
      async () => {
        const order = await placeOrder({
          items: basket.map(({ id, quantity }) => ({ product_id: id, quantity })),
          shipping_address: { ...address, country: COUNTRIES[address.country] ?? "" },
        });
        setPlaced(order);
        props.onPlaced();
      },
    );

  return (
    <View>
      <Text style={styles.title}>Your basket</Text>
      {basket.map((line) => (
        <View key={line.id} style={styles.line}>
          <Text style={styles.grow}>
            {line.quantity} × {line.name}
          </Text>
          <Text>{money(line.price * line.quantity)}</Text>
          <Button
            id={`remove-${line.id}`}
            label="Remove"
            says={`Remove ${line.name}`}
            plain
            onPress={() => {
              props.onRemove(line.id);
              // What the API said was of the basket as it was.
              clear();
            }}
          />
        </View>
      ))}
      <View style={styles.line}>
        <Text style={styles.rowName}>Total</Text>
        <Text testID="total" style={styles.rowName}>
          {money(total)}
        </Text>
      </View>
      {props.signedIn ? (
        <View>
          <Field
            id="line1"
            label="Street address"
            value={address.line1}
            onChange={set("line1")}
            error={errors.line1}
          />
          <Field
            id="city"
            label="City"
            value={address.city}
            onChange={set("city")}
            error={errors.city}
          />
          <Field
            id="postalCode"
            label="Postal code"
            value={address.postal_code}
            onChange={set("postal_code")}
            error={errors.postal_code}
            input={{ keyboardType: "number-pad" }}
          />
          <Select
            id="country"
            label="Country"
            options={Object.keys(COUNTRIES)}
            value={address.country}
            placeholder="Choose a country"
            onChange={set("country")}
            error={errors.country}
          />
          <Problem text={problem ?? refused} />
          <Button
            id="submit"
            label={busy ? "Placing…" : "Place order"}
            onPress={() => void place()}
          />
        </View>
      ) : (
        <Button id="sign-in-to-order" label="Sign in to order" onPress={props.onSignIn} />
      )}
    </View>
  );
}
