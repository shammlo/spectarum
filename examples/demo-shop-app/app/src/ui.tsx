import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, type TextInputProps, View } from "react-native";
import { Refused } from "./api";

/**
 * A labelled text field. Its input has the field's key as `testID`, and its error the key with
 * `-error`: what @spectarum/appium looks for first.
 */
export function Field(props: {
  id: string;
  label: string;
  value: string;
  error?: string | undefined;
  onChange(value: string): void;
  input?: TextInputProps;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{props.label}</Text>
      <TextInput
        testID={props.id}
        accessibilityLabel={props.label}
        style={[styles.input, props.error ? styles.invalid : null]}
        value={props.value}
        onChangeText={props.onChange}
        autoCapitalize="none"
        autoCorrect={false}
        {...props.input}
      />
      <FieldError id={props.id} error={props.error} />
    </View>
  );
}

export function FieldError({ id, error }: { id: string; error?: string | undefined }) {
  if (!error) return null;
  return (
    <Text testID={`${id}-error`} style={styles.error}>
      {error}
    </Text>
  );
}

/**
 * A dropdown: a control that shows the chosen option and opens the list below it. The control has
 * the field's key as `testID`, each option `<key>-<option>` (`country-united-states`).
 */
export function Select(props: {
  id: string;
  label: string;
  options: readonly string[];
  value: string;
  placeholder: string;
  error?: string | undefined;
  onChange(value: string): void;
}) {
  const [open, setOpen] = useState(false);
  const shown = props.value === "" ? props.placeholder : props.value;
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{props.label}</Text>
      <Pressable
        testID={props.id}
        accessibilityRole="button"
        accessibilityLabel={shown}
        onPress={() => setOpen(!open)}
        style={[styles.input, props.error ? styles.invalid : null]}
      >
        <Text>{shown}</Text>
      </Pressable>
      {open ? (
        <View style={styles.list}>
          {props.options.map((option) => (
            <Pressable
              key={option}
              testID={`${props.id}-${option.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
              accessibilityRole="button"
              onPress={() => {
                props.onChange(option);
                setOpen(false);
              }}
              style={styles.listItem}
            >
              <Text>{option}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <FieldError id={props.id} error={props.error} />
    </View>
  );
}

export function Button(props: {
  id: string;
  label: string;
  onPress(): void;
  /** Less than the screen's main button. */
  plain?: boolean;
  /** What a screen reader says, where the label alone does not tell one button from the next. */
  says?: string;
}) {
  return (
    <Pressable
      testID={props.id}
      accessibilityRole="button"
      accessibilityLabel={props.says}
      onPress={props.onPress}
      style={[styles.button, props.plain ? styles.plain : null]}
    >
      <Text style={[styles.buttonText, props.plain ? styles.link : null]}>{props.label}</Text>
    </Pressable>
  );
}

/** A problem with the whole screen: the store out of reach, or what the API answered. */
export function Problem({ text }: { text?: string | undefined }) {
  if (!text) return null;
  return (
    <Text testID="problem" style={[styles.empty, styles.danger]}>
      {text}
    </Text>
  );
}

/** What a screen shows, read again when `key` changes: the latest answer, or why there is none. */
export function useLoaded<T>(
  key: string,
  read: () => Promise<T>,
  delay = 0,
): { readonly found?: T; readonly problem?: string } {
  const [state, setState] = useState<{ found?: T; problem?: string }>({});
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for what `read` reads.
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      read()
        .then((found) => live && setState({ found }))
        .catch((error: Error) => live && setState({ problem: error.message }));
    }, delay);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]);
  return state;
}

/** Runs a form's submit, and keeps what the API refused: per field, or for the whole form. */
export function useSubmit() {
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (
    checked: Readonly<Record<string, string>>,
    send: () => Promise<void>,
  ): Promise<void> => {
    setErrors(checked);
    setProblem(undefined);
    if (Object.keys(checked).length > 0) return;
    setBusy(true);
    try {
      await send();
    } catch (error) {
      const fields = error instanceof Refused ? error.fields : {};
      setErrors(fields);
      if (Object.keys(fields).length === 0) setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const clear = () => {
    setErrors({});
    setProblem(undefined);
  };
  return { errors, problem, busy, submit, clear };
}

/** The fields left empty, each with what to say. */
export function missing(
  values: Readonly<Record<string, string>>,
  say: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(say).filter(([key]) => (values[key] ?? "").trim() === ""),
  );
}

export const styles = StyleSheet.create({
  title: { fontSize: 24, fontWeight: "600", marginBottom: 16 },
  field: { marginBottom: 16 },
  label: { fontSize: 14, marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: "#bbb",
    borderRadius: 6,
    padding: 10,
    fontSize: 16,
    minHeight: 48,
  },
  invalid: { borderColor: "#c62828" },
  error: { color: "#c62828", marginTop: 4 },
  danger: { color: "#c62828" },
  list: { borderWidth: 1, borderColor: "#bbb", borderTopWidth: 0, borderRadius: 6 },
  listItem: { padding: 12, minHeight: 48 },
  button: { backgroundColor: "#1b6e4b", borderRadius: 6, padding: 14, marginTop: 8, minHeight: 48 },
  buttonText: { color: "#fff", textAlign: "center", fontSize: 16, fontWeight: "600" },
  plain: { backgroundColor: "transparent" },
  link: { color: "#1b6e4b" },
  row: { borderBottomWidth: 1, borderColor: "#ddd" },
  rowMain: { paddingVertical: 12, minHeight: 56 },
  rowName: { fontSize: 16, fontWeight: "600" },
  line: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingVertical: 8,
  },
  grow: { flex: 1 },
  value: { fontSize: 16, marginBottom: 12 },
  empty: { marginTop: 16, color: "#555" },
  success: { fontSize: 20, color: "#1b6e4b", marginVertical: 16 },
});
