import { useState } from "react";
import { Text, View } from "react-native";
import { signIn, signUp } from "./api";
import { Button, Field, missing, Problem, styles, useSubmit } from "./ui";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Who is signed in; else the form to sign in with, and the one to make an account. */
export function AccountScreen(props: {
  user: string | undefined;
  onSignedIn(name: string): void;
  onSignOut(): void;
}) {
  const [joining, setJoining] = useState(false);
  if (props.user !== undefined) {
    return (
      <View>
        <Text testID="success" style={styles.success}>
          Signed in as {props.user}
        </Text>
        <Button id="sign-out" label="Sign out" plain onPress={props.onSignOut} />
      </View>
    );
  }
  return (
    <View>
      {joining ? <SignUp onDone={props.onSignedIn} /> : <SignIn onDone={props.onSignedIn} />}
      <Button
        id={joining ? "open-sign-in" : "open-sign-up"}
        label={joining ? "I have an account" : "Create an account"}
        plain
        onPress={() => setJoining(!joining)}
      />
    </View>
  );
}

function SignIn({ onDone }: { onDone(name: string): void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { errors, problem, busy, submit } = useSubmit();
  const send = () =>
    submit(
      missing({ email, password }, { email: "Enter your email", password: "Enter your password" }),
      async () => onDone(await signIn(email, password)),
    );
  return (
    <View>
      <Text style={styles.title}>Sign in to your account</Text>
      <Field
        id="email"
        label="Email"
        value={email}
        onChange={setEmail}
        error={errors.email}
        input={{ keyboardType: "email-address" }}
      />
      <Field
        id="password"
        label="Password"
        value={password}
        onChange={setPassword}
        error={errors.password}
        input={{ secureTextEntry: true }}
      />
      <Problem text={problem} />
      <Button id="submit" label={busy ? "Signing in…" : "Sign in"} onPress={() => void send()} />
    </View>
  );
}

function SignUp({ onDone }: { onDone(name: string): void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { errors, problem, busy, submit } = useSubmit();
  const send = () =>
    submit(
      {
        ...missing(
          { name, email, password },
          { name: "Enter your name", email: "Enter your email", password: "Choose a password" },
        ),
        ...(name.length > 100 ? { name: "Use 100 characters or fewer" } : {}),
        ...(email !== "" && !EMAIL.test(email) ? { email: "Enter a valid email" } : {}),
        ...(password !== "" && password.length < 8 ? { password: "Use 8 characters or more" } : {}),
      },
      async () => onDone(await signUp(name, email, password)),
    );
  return (
    <View>
      <Text style={styles.title}>Create your account</Text>
      <Field id="name" label="Name" value={name} onChange={setName} error={errors.name} />
      <Field
        id="email"
        label="Email"
        value={email}
        onChange={setEmail}
        error={errors.email}
        input={{ keyboardType: "email-address" }}
      />
      <Field
        id="password"
        label="Password"
        value={password}
        onChange={setPassword}
        error={errors.password}
        input={{ secureTextEntry: true }}
      />
      <Problem text={problem} />
      <Button
        id="submit"
        label={busy ? "Creating…" : "Create account"}
        onPress={() => void send()}
      />
    </View>
  );
}
