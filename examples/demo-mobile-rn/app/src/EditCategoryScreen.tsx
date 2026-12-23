import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { type Category, call, nameError } from "./api";
import { checkCategory, type Errors } from "./CategoryScreen";
import { Button, Field, styles } from "./ui";

/**
 * The edit screen of a category, opened by the deep link
 * `spectarum-demo://app/categories/<id>/edit`: it loads the category from the demo API, and
 * "Save category" sends the edit back with PUT.
 */
export function EditCategoryScreen({ id }: { id: number }) {
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    call("GET", `/categories/${id}`)
      .then((answer) => {
        if (!live) return;
        if (!answer.ok) {
          setErrors({ name: `Category ${id}: the API answered ${answer.status}` });
          return;
        }
        const category = answer.body as unknown as Category;
        setName(category.name);
        setDescription(category.description ?? "");
        setLoaded(true);
      })
      .catch((error: Error) => {
        if (live) setErrors({ name: `The API cannot be reached: ${error.message}` });
      });
    return () => {
      live = false;
    };
  }, [id]);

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
      const answer = await call("PUT", `/categories/${id}`, {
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
      <Text style={styles.title}>Edit category</Text>
      <Field id="name" label="Name" value={name} onChange={setName} error={errors.name} />
      <Field
        id="description"
        label="Description"
        value={description}
        onChange={setDescription}
        error={errors.description}
        input={{ multiline: true }}
      />
      {loaded ? (
        <Button
          id="submit"
          label={saving ? "Saving…" : "Save category"}
          onPress={() => void submit()}
        />
      ) : null}
    </View>
  );
}
