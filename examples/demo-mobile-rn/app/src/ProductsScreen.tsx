import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { call } from "./api";
import { Select, styles } from "./ui";

interface Product {
  readonly id: number;
  readonly name: string;
  readonly sku: string;
  readonly status: string;
}

const STATUSES = ["draft", "published", "archived"] as const;

/**
 * The products, newest first, filtered by status, opened by `spectarum-demo://app/products`. A row
 * shows no Delete of its own: a long press on it does.
 */
export function ProductsScreen() {
  const [status, setStatus] = useState("");
  const [rows, setRows] = useState<readonly Product[]>();
  const [problem, setProblem] = useState<string>();
  const [pressed, setPressed] = useState<number>();

  const load = useCallback(async (only: string) => {
    const filter = only === "" ? "" : `&status=${only}`;
    const answer = await call("GET", `/products?ordering=-id${filter}`);
    if (!answer.ok) throw new Error(`The API answered ${answer.status}`);
    return answer.body.data as readonly Product[];
  }, []);

  useEffect(() => {
    let live = true;
    load(status)
      .then((found) => live && setRows(found))
      .catch((error: Error) => {
        if (live) setProblem(`The products did not load: ${error.message}`);
      });
    return () => {
      live = false;
    };
  }, [status, load]);

  const remove = async (id: number) => {
    try {
      const answer = await call("DELETE", `/products/${id}`);
      if (answer.ok) setRows((shown) => shown?.filter((row) => row.id !== id));
      else setProblem(`The product was not deleted: the API answered ${answer.status}`);
    } catch (error) {
      setProblem(`The API cannot be reached: ${(error as Error).message}`);
    }
  };
  const ask = ({ id, name }: Product) =>
    Alert.alert("Delete this product?", name, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void remove(id) },
    ]);

  return (
    <View>
      <Text style={styles.title}>Products</Text>
      <Select
        id="status"
        label="Status"
        options={STATUSES}
        value={status}
        placeholder="Any status"
        onChange={setStatus}
      />
      {problem ? <Text style={[styles.empty, styles.danger]}>{problem}</Text> : null}
      {rows?.map((row) => (
        <View key={row.id} testID={`row-${row.id}`} style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Long press for actions"
            style={styles.rowMain}
            onLongPress={() => setPressed(row.id)}
          >
            <Text testID="name" style={styles.rowName}>
              {row.name}
            </Text>
            <Text testID="sku">{row.sku}</Text>
            <Text testID="status">{row.status}</Text>
          </Pressable>
          {pressed === row.id ? (
            <Pressable
              accessibilityRole="button"
              accessibilityHint={row.name}
              style={styles.rowAction}
              onPress={() => ask(row)}
            >
              <Text style={styles.danger}>Delete</Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </View>
  );
}
