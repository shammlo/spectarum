import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { type Category, call } from "./api";
import { styles } from "./ui";

/**
 * The categories, searched as you type, opened by `spectarum-demo://app/categories`. Each row is
 * `row-<id>`: a tap opens the category, and Delete asks first.
 */
export function CategoriesScreen({ onOpen }: { onOpen(id: number): void }) {
  const [term, setTerm] = useState("");
  const [rows, setRows] = useState<readonly Category[]>();
  const [problem, setProblem] = useState<string>();

  const load = useCallback(async (search: string) => {
    const query = search === "" ? "" : `?search=${encodeURIComponent(search)}`;
    const answer = await call("GET", `/categories${query}`);
    if (!answer.ok) throw new Error(`The API answered ${answer.status}`);
    return answer.body.data as readonly Category[];
  }, []);

  useEffect(() => {
    let live = true;
    // A moment for the next key, so a word is one request.
    const timer = setTimeout(() => {
      load(term)
        .then((found) => {
          if (!live) return;
          setRows(found);
          setProblem(undefined);
        })
        .catch((error: Error) => {
          if (live) setProblem(`The categories did not load: ${error.message}`);
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [term, load]);

  const remove = async (id: number) => {
    try {
      const answer = await call("DELETE", `/categories/${id}`);
      if (answer.ok) setRows((shown) => shown?.filter((row) => row.id !== id));
      else setProblem(`The category was not deleted: the API answered ${answer.status}`);
    } catch (error) {
      setProblem(`The API cannot be reached: ${(error as Error).message}`);
    }
  };
  const ask = ({ id, name }: Category) =>
    Alert.alert("Delete this category?", name, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void remove(id) },
    ]);

  return (
    <View>
      <Text style={styles.title}>Categories</Text>
      <TextInput
        testID="search"
        accessibilityLabel="Search"
        placeholder="Search"
        style={styles.input}
        value={term}
        onChangeText={setTerm}
        autoCapitalize="none"
        autoCorrect={false}
      />
      {problem ? <Text style={[styles.empty, styles.danger]}>{problem}</Text> : null}
      {rows?.length === 0 ? <Text style={styles.empty}>No categories found</Text> : null}
      {rows?.map((row) => (
        <View key={row.id} testID={`row-${row.id}`} style={styles.row}>
          <Pressable
            accessibilityRole="button"
            style={styles.rowMain}
            onPress={() => onOpen(row.id)}
          >
            <Text testID="name" style={styles.rowName}>
              {row.name}
            </Text>
            {row.description ? <Text testID="description">{row.description}</Text> : null}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityHint={row.name}
            style={styles.rowAction}
            onPress={() => ask(row)}
          >
            <Text style={styles.danger}>Delete</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}
