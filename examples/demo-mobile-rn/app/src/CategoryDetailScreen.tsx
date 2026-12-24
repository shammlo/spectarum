import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { type Category, call } from "./api";
import { styles } from "./ui";

/** One category, opened by its row or by `spectarum-demo://app/categories/<id>`. */
export function CategoryDetailScreen({ id }: { id: number }) {
  const [category, setCategory] = useState<Category>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    let live = true;
    call("GET", `/categories/${id}`)
      .then((answer) => {
        if (!live) return;
        if (answer.ok) setCategory(answer.body as unknown as Category);
        else setProblem(`Category ${id}: the API answered ${answer.status}`);
      })
      .catch((error: Error) => {
        if (live) setProblem(`The API cannot be reached: ${error.message}`);
      });
    return () => {
      live = false;
    };
  }, [id]);

  if (problem) return <Text style={[styles.empty, styles.danger]}>{problem}</Text>;
  if (!category) return <Text style={styles.empty}>Loading…</Text>;
  return (
    <View>
      <Text style={styles.label}>Name</Text>
      <Text testID="name" style={styles.title}>
        {category.name}
      </Text>
      <Text style={styles.label}>Description</Text>
      <Text testID="description">{category.description ?? ""}</Text>
    </View>
  );
}
