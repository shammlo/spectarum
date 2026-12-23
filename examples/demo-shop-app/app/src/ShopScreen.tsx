import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { money, product, products } from "./api";
import { Button, Problem, styles, useLoaded } from "./ui";

/** What is on sale, searched as you type. Each row is `row-<id>`; a tap opens the product. */
export function ShopScreen({ onOpen }: { onOpen(id: number): void }) {
  const [term, setTerm] = useState("");
  // A moment for the next key, so a word is one request.
  const { found, problem } = useLoaded(term, () => products(term), 250);
  return (
    <View>
      <Text style={styles.title}>Shop</Text>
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
      <Problem text={problem} />
      {found?.length === 0 ? <Text style={styles.empty}>Nothing found</Text> : null}
      {found?.map((item) => (
        <View key={item.id} testID={`row-${item.id}`} style={styles.row}>
          <Pressable
            accessibilityRole="button"
            style={styles.rowMain}
            onPress={() => onOpen(item.id)}
          >
            <Text testID="name" style={styles.rowName}>
              {item.name}
            </Text>
            <Text testID="price">{money(item.price)}</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

/** One product, opened by its row or by `spectarum-shop://app/products/<id>`. */
export function ProductScreen({ id, onAdd }: { id: number; onAdd(item: Line): void }) {
  const { found, problem } = useLoaded(String(id), () => product(id));
  const [added, setAdded] = useState(false);
  if (problem) return <Problem text={problem} />;
  if (!found) return <Text style={styles.empty}>Loading…</Text>;
  return (
    <View>
      <Text testID="name" style={styles.title}>
        {found.name}
      </Text>
      <Text style={styles.label}>Price</Text>
      <Text testID="price" style={styles.value}>
        {money(found.price)}
      </Text>
      <Text style={styles.label}>Category</Text>
      <Text testID="category" style={styles.value}>
        {found.category}
      </Text>
      {found.description ? <Text style={styles.value}>{found.description}</Text> : null}
      {found.in_stock ? (
        <Button
          id="add-to-basket"
          label="Add to basket"
          onPress={() => {
            onAdd({ id, name: found.name, price: found.price });
            setAdded(true);
          }}
        />
      ) : (
        <Text testID="sold-out">Sold out</Text>
      )}
      {added ? (
        <Text testID="added" style={styles.success}>
          Added to your basket
        </Text>
      ) : null}
    </View>
  );
}

/** A product in the basket. */
export interface Line {
  readonly id: number;
  readonly name: string;
  readonly price: number;
}
