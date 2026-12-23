import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { money, order, orders } from "./api";
import { Problem, Select, styles, useLoaded } from "./ui";

const STATUSES = ["pending", "paid", "cancelled", "refunded"] as const;

/** The signed-in customer's orders, newest first, narrowed by status. */
export function OrdersScreen({ onOpen }: { onOpen(id: number): void }) {
  const [status, setStatus] = useState("");
  const { found, problem } = useLoaded(status, () => orders(status));
  return (
    <View>
      <Text style={styles.title}>My orders</Text>
      <Select
        id="status"
        label="Status"
        options={STATUSES}
        value={status}
        placeholder="Any status"
        onChange={setStatus}
      />
      <Problem text={problem} />
      {found?.length === 0 ? <Text style={styles.empty}>No orders yet</Text> : null}
      {found?.map((item) => (
        <View key={item.id} testID={`row-${item.id}`} style={styles.row}>
          <Pressable
            accessibilityRole="button"
            style={styles.rowMain}
            onPress={() => onOpen(item.id)}
          >
            <Text testID="id" style={styles.rowName}>
              Order #{item.id}
            </Text>
            <Text testID="total">{money(item.total)}</Text>
            <Text testID="status">{item.status}</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

/** One order, opened by its row or by `spectarum-shop://app/orders/<id>`. */
export function OrderScreen({ id }: { id: number }) {
  const { found, problem } = useLoaded(String(id), () => order(id));
  if (problem) return <Problem text={problem} />;
  if (!found) return <Text style={styles.empty}>Loading…</Text>;
  return (
    <View>
      <Text testID="id" style={styles.title}>
        Order #{found.id}
      </Text>
      <Text style={styles.label}>Status</Text>
      <Text testID="status" style={styles.value}>
        {found.status}
      </Text>
      {found.items.map((item) => (
        <View key={item.product_id} style={styles.line}>
          <Text>
            {item.quantity} × {item.product_name}
          </Text>
          <Text>{money(item.unit_price * item.quantity)}</Text>
        </View>
      ))}
      <Text style={styles.label}>Total</Text>
      <Text testID="total" style={styles.value}>
        {money(found.total)}
      </Text>
    </View>
  );
}
