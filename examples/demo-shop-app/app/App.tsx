import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Linking, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { AccountScreen } from "./src/AccountScreen";
import { signOut } from "./src/api";
import { type Basket, BasketScreen } from "./src/BasketScreen";
import { OrderScreen, OrdersScreen } from "./src/OrdersScreen";
import { type Line, ProductScreen, ShopScreen } from "./src/ShopScreen";

const TABS = { shop: "Shop", basket: "Basket", orders: "Orders", account: "Account" } as const;
type Tab = keyof typeof TABS;

/** The tab that is open, and the product or the order opened in it. */
interface Screen {
  readonly tab: Tab;
  readonly id?: number;
}

/** The screen a deep link opens: `spectarum-shop://app/products/12`, `/orders`, `/orders/7`. */
function screenOf(url: string | null | undefined): Screen | undefined {
  const match = /^spectarum-shop:\/\/app\/(products|orders)(?:\/(\d+))?\/?$/.exec(url ?? "");
  if (!match) return undefined;
  const tab = match[1] === "orders" ? "orders" : "shop";
  return match[2] === undefined ? { tab } : { tab, id: Number(match[2]) };
}

/**
 * The store's app for its customers: what is on sale, a basket, their own orders and their account.
 * The staff's side of the same store is the dashboard, examples/demo-web-react.
 */
export default function App() {
  const [screen, setScreen] = useState<Screen>({ tab: "shop" });
  const [basket, setBasket] = useState<Basket>([]);
  const [user, setUser] = useState<string>();

  useEffect(() => {
    const open = (url: string | null | undefined) => {
      const linked = screenOf(url);
      if (linked) setScreen(linked);
    };
    void Linking.getInitialURL().then(open);
    const subscription = Linking.addEventListener("url", ({ url }) => open(url));
    return () => subscription.remove();
  }, []);

  const add = (item: Line) =>
    setBasket((now) =>
      now.some(({ id }) => id === item.id)
        ? now.map((line) => (line.id === item.id ? { ...line, quantity: line.quantity + 1 } : line))
        : [...now, { ...item, quantity: 1 }],
    );
  const { tab, id } = screen;
  const signedIn = user !== undefined;
  const toAccount = () => setScreen({ tab: "account" });

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        key={`${tab}-${id ?? ""}`}
        contentContainerStyle={styles.page}
        keyboardShouldPersistTaps="handled"
      >
        {tab === "shop" && id === undefined ? (
          <ShopScreen onOpen={(opened) => setScreen({ tab, id: opened })} />
        ) : null}
        {tab === "shop" && id !== undefined ? <ProductScreen id={id} onAdd={add} /> : null}
        {tab === "basket" ? (
          <BasketScreen
            basket={basket}
            signedIn={signedIn}
            onSignIn={toAccount}
            onRemove={(removed) => setBasket((now) => now.filter((line) => line.id !== removed))}
            onPlaced={() => setBasket([])}
          />
        ) : null}
        {tab === "orders" && !signedIn ? (
          <View>
            <Text style={styles.note}>Sign in to see your orders</Text>
          </View>
        ) : null}
        {tab === "orders" && signedIn && id === undefined ? (
          <OrdersScreen onOpen={(opened) => setScreen({ tab, id: opened })} />
        ) : null}
        {tab === "orders" && signedIn && id !== undefined ? <OrderScreen id={id} /> : null}
        {tab === "account" ? (
          <AccountScreen
            user={user}
            onSignedIn={setUser}
            onSignOut={() => {
              signOut();
              setUser(undefined);
            }}
          />
        ) : null}
      </ScrollView>
      <View style={styles.tabs}>
        {(Object.keys(TABS) as Tab[]).map((name) => (
          <Pressable
            key={name}
            testID={`tab-${name}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: name === tab }}
            style={styles.tab}
            onPress={() => setScreen({ tab: name })}
          >
            <Text style={name === tab ? styles.current : styles.other}>{TABS[name]}</Text>
          </Pressable>
        ))}
      </View>
      <StatusBar style="auto" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#fff" },
  page: { padding: 24, paddingTop: 48 },
  note: { fontSize: 16, color: "#555" },
  tabs: { flexDirection: "row", borderTopWidth: 1, borderColor: "#ddd", paddingBottom: 24 },
  tab: { flex: 1, minHeight: 56, alignItems: "center", justifyContent: "center" },
  current: { color: "#1b6e4b", fontWeight: "700" },
  other: { color: "#555" },
});
