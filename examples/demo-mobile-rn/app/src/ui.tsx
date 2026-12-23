import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, type TextInputProps, View } from "react-native";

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

/** A radio option: role "radio", so Android reports it as checkable and checked. */
export function Option(props: { id: string; label: string; checked: boolean; onPress(): void }) {
  return (
    <Pressable
      testID={props.id}
      accessibilityRole="radio"
      accessibilityState={{ checked: props.checked }}
      onPress={props.onPress}
      style={styles.option}
    >
      <View style={[styles.dot, props.checked ? styles.dotOn : null]} />
      <Text>{props.label}</Text>
    </Pressable>
  );
}

export function Checkbox(props: {
  id: string;
  label: string;
  checked: boolean;
  onChange(checked: boolean): void;
}) {
  return (
    <Pressable
      testID={props.id}
      accessibilityRole="checkbox"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.checked }}
      onPress={() => props.onChange(!props.checked)}
      style={styles.option}
    >
      <View style={[styles.box, props.checked ? styles.dotOn : null]} />
      <Text>{props.label}</Text>
    </Pressable>
  );
}

/**
 * A dropdown with no library: a control that shows the chosen option (its accessibility label,
 * so it reads as the choice) and opens the list below it. The control has the field's key as
 * `testID`, each option `<key>-<option>` (`seats-up-to-5`).
 */
export function Select(props: {
  id: string;
  label: string;
  options: readonly string[];
  value: string;
  placeholder: string;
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
        style={styles.input}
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
    </View>
  );
}

export function Button(props: { id: string; label: string; onPress(): void }) {
  return (
    <Pressable
      testID={props.id}
      accessibilityRole="button"
      onPress={props.onPress}
      style={styles.button}
    >
      <Text style={styles.buttonText}>{props.label}</Text>
    </Pressable>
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
  option: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: "#555" },
  box: { width: 18, height: 18, borderRadius: 3, borderWidth: 2, borderColor: "#555" },
  dotOn: { backgroundColor: "#3d3df5", borderColor: "#3d3df5" },
  list: { borderWidth: 1, borderColor: "#bbb", borderTopWidth: 0, borderRadius: 6 },
  listItem: { padding: 12, minHeight: 48 },
  button: { backgroundColor: "#3d3df5", borderRadius: 6, padding: 14, marginTop: 8, minHeight: 48 },
  buttonText: { color: "#fff", textAlign: "center", fontSize: 16, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: "#ddd" },
  rowMain: { flex: 1, paddingVertical: 12, minHeight: 48 },
  rowName: { fontSize: 16, fontWeight: "600" },
  rowAction: { padding: 12, minHeight: 48, justifyContent: "center" },
  switch: { minHeight: 48, minWidth: 48 },
  danger: { color: "#c62828" },
  empty: { marginTop: 16, color: "#555" },
  success: { fontSize: 20, color: "#2e7d32", marginTop: 16 },
});
