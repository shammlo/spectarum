import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { CategoriesScreen } from "./src/CategoriesScreen";
import { CategoryDetailScreen } from "./src/CategoryDetailScreen";
import { CategoryScreen } from "./src/CategoryScreen";
import { EditCategoryScreen } from "./src/EditCategoryScreen";
import { ProductsScreen } from "./src/ProductsScreen";
import { SignInScreen } from "./src/SignInScreen";
import { SignupScreen } from "./src/SignupScreen";
import { VisitScreen } from "./src/VisitScreen";

type Screen =
  | { name: "signup" }
  | { name: "category" }
  | { name: "visit" }
  | { name: "sign-in" }
  | { name: "products" }
  | { name: "categories" }
  | { name: "detail"; id: number }
  | { name: "edit"; id: number };

/**
 * The screen a deep link opens: `spectarum-demo://app/products`, `/sign-in`, `/categories`, a category's
 * `/categories/12` or its `/categories/12/edit`, else none.
 */
function screenOf(url: string | null | undefined): Screen | undefined {
  if (url && /^spectarum-demo:\/\/app\/products\/?$/.test(url)) return { name: "products" };
  if (url && /^spectarum-demo:\/\/app\/sign-in\/?$/.test(url)) return { name: "sign-in" };
  const match = url && /^spectarum-demo:\/\/app\/categories(?:\/(\d+)(\/edit)?)?\/?$/.exec(url);
  if (!match) return undefined;
  if (match[1] === undefined) return { name: "categories" };
  return { name: match[2] ? "edit" : "detail", id: Number(match[1]) };
}

/**
 * The demo app: the signup form, a category form that saves through the demo API, a visit form
 * with the system's pickers, and, which deep links open, the sign-in form and the lists of products and categories and a category's detail and
 * edit screens.
 */
export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: "signup" });

  useEffect(() => {
    const open = (url: string | null | undefined) => {
      const linked = screenOf(url);
      if (linked) setScreen(linked);
    };
    void Linking.getInitialURL().then(open);
    const subscription = Linking.addEventListener("url", ({ url }) => open(url));
    return () => subscription.remove();
  }, []);

  const toSignup = useCallback(() => setScreen({ name: "signup" }), []);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <View style={styles.nav}>
          {screen.name === "signup" ? (
            <>
              <Pressable
                testID="open-categories"
                accessibilityRole="button"
                style={styles.navItem}
                onPress={() => setScreen({ name: "categories" })}
              >
                <Text style={styles.link}>Categories</Text>
              </Pressable>
              <Pressable
                testID="open-category"
                accessibilityRole="button"
                style={styles.navItem}
                onPress={() => setScreen({ name: "category" })}
              >
                <Text style={styles.link}>New category</Text>
              </Pressable>
              <Pressable
                testID="open-visit"
                accessibilityRole="button"
                style={styles.navItem}
                onPress={() => setScreen({ name: "visit" })}
              >
                <Text style={styles.link}>Book a visit</Text>
              </Pressable>
            </>
          ) : (
            <Pressable
              testID="open-signup"
              accessibilityRole="button"
              style={styles.navItem}
              onPress={toSignup}
            >
              <Text style={styles.link}>Back to sign up</Text>
            </Pressable>
          )}
        </View>
        {screen.name === "signup" ? <SignupScreen /> : null}
        {screen.name === "category" ? <CategoryScreen onLeave={toSignup} /> : null}
        {screen.name === "visit" ? <VisitScreen /> : null}
        {screen.name === "sign-in" ? <SignInScreen /> : null}
        {screen.name === "products" ? <ProductsScreen /> : null}
        {screen.name === "categories" ? (
          <CategoriesScreen onOpen={(id) => setScreen({ name: "detail", id })} />
        ) : null}
        {screen.name === "detail" ? <CategoryDetailScreen key={screen.id} id={screen.id} /> : null}
        {screen.name === "edit" ? <EditCategoryScreen key={screen.id} id={screen.id} /> : null}
      </ScrollView>
      <StatusBar style="auto" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#fff" },
  page: { padding: 24, paddingTop: 48 },
  nav: { flexDirection: "row", justifyContent: "flex-end", gap: 16, marginBottom: 16 },
  navItem: { minHeight: 48, minWidth: 48, justifyContent: "center" },
  link: { color: "#3d3df5", fontSize: 16 },
});
