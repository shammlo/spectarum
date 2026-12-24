import { useEffect, useState } from "react";
import { Alert, BackHandler, Text, View } from "react-native";
import { call, nameError } from "./api";
import { Button, Field, styles } from "./ui";

export type Errors = Partial<Record<"name" | "description", string>>;

/** What the app checks before it sends a category: a name of 1 to 100, a description to 500. */
export function checkCategory(name: string, description: string): Errors {
  const found: Errors = {};
  if (name.trim() === "") found.name = "Enter a name";
  else if (name.length > 100) found.name = "Use 100 characters or fewer";
  if (description.length > 500) found.description = "Use 500 characters or fewer";
  return found;
}

/**
 * A category form that creates the category through the demo API. Back asks before it drops what
 * was typed; `onLeave` leaves the form.
 */
export function CategoryScreen({ onLeave }: { onLeave(): void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const dirty = !saved && (name !== "" || description !== "");
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!dirty) {
        onLeave();
        return true;
      }
      Alert.alert("Discard changes?", "The category is not saved.", [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: onLeave },
      ]);
      return true;
    });
    return () => subscription.remove();
  }, [dirty, onLeave]);

  if (saved) {
    return (
      <Text testID="success" style={styles.success}>
        Category saved
      </Text>
    );
  }

  const submit = async () => {
    const found = checkCategory(name, description);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      const answer = await call("POST", "/categories", {
        name,
        description: description === "" ? null : description,
      });
      if (answer.ok) {
        setSaved(true);
        return;
      }
      setErrors({ name: nameError(answer) });
    } catch (error) {
      setErrors({ name: `The API cannot be reached: ${(error as Error).message}` });
    } finally {
      setSaving(false);
    }
  };

  return (
    <View>
      <Text style={styles.title}>New category</Text>
      <Field id="name" label="Name" value={name} onChange={setName} error={errors.name} />
      <Field
        id="description"
        label="Description"
        value={description}
        onChange={setDescription}
        error={errors.description}
        input={{ multiline: true }}
      />
      <Button
        id="submit"
        label={saving ? "Saving…" : "Save category"}
        onPress={() => void submit()}
      />
    </View>
  );
}
