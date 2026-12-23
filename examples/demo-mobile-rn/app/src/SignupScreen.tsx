import { useState } from "react";
import { Text, View } from "react-native";
import { Button, Checkbox, Field, FieldError, Option, Select, styles } from "./ui";

type Plan = "Free" | "Team";
type Errors = Partial<Record<"email" | "password" | "company" | "start" | "terms", string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SEATS = ["1", "Up to 5", "Up to 20"] as const;

/**
 * The signup form of the web demos: email, password of 8 or more, plan Free or Team, a company
 * when Team, seats, a start date from 2024 to 2030 typed as YYYY-MM-DD, the terms. Checked when
 * "Create account" is tapped.
 */
export function SignupScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [plan, setPlan] = useState<Plan>("Free");
  const [company, setCompany] = useState("");
  const [seats, setSeats] = useState("");
  const [start, setStart] = useState("");
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [done, setDone] = useState(false);

  if (done) {
    return (
      <Text testID="success" style={styles.success}>
        Account created
      </Text>
    );
  }

  const submit = () => {
    const found: Errors = {};
    if (email.trim() === "") found.email = "Enter your email";
    else if (!EMAIL.test(email)) found.email = "Enter a valid email";
    if (password === "") found.password = "Enter a password";
    else if (password.length < 8) found.password = "Use 8 characters or more";
    if (plan === "Team" && company.trim() === "") found.company = "Enter your company";
    if (start !== "" && !DATE.test(start)) found.start = "Use YYYY-MM-DD";
    else if (start !== "" && start < "2024-01-01") found.start = "Pick a date in 2024 or later";
    else if (start > "2030-12-31") found.start = "Pick a date in 2030 or earlier";
    if (!terms) found.terms = "Accept the terms to continue";
    setErrors(found);
    if (Object.keys(found).length === 0) setDone(true);
  };

  return (
    <View>
      <Text style={styles.title}>Create your account</Text>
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
      <Text style={styles.label}>Plan</Text>
      <View testID="plan" accessibilityRole="radiogroup" style={styles.field}>
        {(["Free", "Team"] as const).map((option) => (
          <Option
            key={option}
            id={`plan-${option.toLowerCase()}`}
            label={option}
            checked={plan === option}
            onPress={() => setPlan(option)}
          />
        ))}
      </View>
      {plan === "Team" ? (
        <Field
          id="company"
          label="Company"
          value={company}
          onChange={setCompany}
          error={errors.company}
        />
      ) : null}
      <Select
        id="seats"
        label="Seats"
        options={SEATS}
        value={seats}
        placeholder="Choose seats"
        onChange={setSeats}
      />
      <Field
        id="start"
        label="Start date"
        value={start}
        onChange={setStart}
        error={errors.start}
        input={{ placeholder: "YYYY-MM-DD", keyboardType: "numbers-and-punctuation" }}
      />
      <View style={styles.field}>
        <Checkbox id="terms" label="I accept the terms" checked={terms} onChange={setTerms} />
        <FieldError id="terms" error={errors.terms} />
      </View>
      <Button id="submit" label="Create account" onPress={submit} />
    </View>
  );
}
