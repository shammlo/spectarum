import { useState } from "react";
import { Text, View } from "react-native";
import { signIn } from "./api";
import { Button, Field, FieldError, styles } from "./ui";

/** The sign-in form: the demo API checks the email and password, and says when they are wrong. */
export function SignInScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string>();
  const [user, setUser] = useState<string>();

  if (user !== undefined) {
    return (
      <Text testID="success" style={styles.success}>
        Signed in as {user}
      </Text>
    );
  }

  const submit = async () => {
    setProblem(undefined);
    try {
      const answer = await signIn(email, password);
      if ("problem" in answer) setProblem(answer.problem);
      else setUser(answer.email);
    } catch (error) {
      setProblem(`The API cannot be reached: ${(error as Error).message}`);
    }
  };

  return (
    <View>
      <Text style={styles.title}>Sign in to your account</Text>
      <Field
        id="email"
        label="Email"
        value={email}
        onChange={setEmail}
        input={{ keyboardType: "email-address" }}
      />
      <Field
        id="password"
        label="Password"
        value={password}
        onChange={setPassword}
        input={{ secureTextEntry: true }}
      />
      <FieldError id="sign-in" error={problem} />
      <Button id="submit" label="Sign in" onPress={() => void submit()} />
    </View>
  );
}
