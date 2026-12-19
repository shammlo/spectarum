import { useState } from "react";
import { Page } from "@/components/page";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

// The signup page: native constraint validation only. The browser blocks submit and holds the
// messages, the Base UI controls through the hidden inputs they render. No backend.

const SEATS = [
  { value: "1", label: "1" },
  { value: "5", label: "Up to 5" },
  { value: "20", label: "Up to 20" },
];
const TOPICS = [
  { value: "api", label: "API testing" },
  { value: "ui", label: "Web forms" },
  { value: "mobile", label: "Mobile" },
];

export function Signup() {
  const [plan, setPlan] = useState<string | null>(null);

  // The browser has already checked every constraint when submit fires.
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email");
    sessionStorage.setItem("spectarum-demo-signup", String(email));
    location.assign("/app/welcome");
  }

  return (
    <Page title="Sign up" heading="Create your account">
      <form onSubmit={submit}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input id="email" name="email" type="email" autoComplete="off" required />
          </Field>
          <Field>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <PasswordInput id="password" name="password" minLength={8} required />
          </Field>
          <Field>
            <FieldLabel htmlFor="birthday">Birthday (optional)</FieldLabel>
            <Input id="birthday" name="birthday" type="date" min="1900-01-01" />
          </Field>
          <Field>
            <FieldLabel htmlFor="meeting">Preferred call time (optional)</FieldLabel>
            <Input id="meeting" name="meeting" type="time" min="09:00" max="17:00" />
          </Field>
          <FieldSet>
            <FieldLegend variant="label">Plan</FieldLegend>
            <RadioGroup name="plan" required value={plan} onValueChange={(v) => setPlan(String(v))}>
              {[
                ["free", "Free"],
                ["team", "Team"],
              ].map(([value, label]) => (
                <Field key={value} orientation="horizontal">
                  <RadioGroupItem value={value} id={`plan-${value}`} />
                  <FieldLabel htmlFor={`plan-${value}`} className="font-normal">
                    {label}
                  </FieldLabel>
                </Field>
              ))}
            </RadioGroup>
          </FieldSet>
          {/* Company is asked for, and required, only on the Team plan. */}
          {plan === "team" && (
            <Field>
              <FieldLabel htmlFor="company">Company</FieldLabel>
              <Input id="company" name="company" required />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="seats">Seats</FieldLabel>
            <Select name="seats" items={SEATS} defaultValue="1">
              <SelectTrigger id="seats" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SEATS.map((seat) => (
                  <SelectItem key={seat.value} value={seat.value}>
                    {seat.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="topics">Topics</FieldLabel>
            <Select name="topics" items={TOPICS} multiple defaultValue={[]}>
              <SelectTrigger id="topics" className="w-full">
                <SelectValue>
                  {(value: string[]) =>
                    value.length === 0
                      ? "Choose topics"
                      : TOPICS.filter((t) => value.includes(t.value))
                          .map((t) => t.label)
                          .join(", ")
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {TOPICS.map((topic) => (
                  <SelectItem key={topic.value} value={topic.value}>
                    {topic.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="colour">Favourite colour</FieldLabel>
            <Input id="colour" name="colour" type="color" defaultValue="#2f6fde" className="w-16" />
          </Field>
          <Field orientation="horizontal">
            <Switch id="newsletter" name="newsletter" />
            <FieldLabel htmlFor="newsletter" className="font-normal">
              Newsletter
            </FieldLabel>
          </Field>
          <Field orientation="horizontal">
            <Checkbox id="terms" name="terms" required />
            <FieldLabel htmlFor="terms" className="font-normal">
              I accept the terms
            </FieldLabel>
          </Field>
          <Button type="submit" className="self-start">
            Create account
          </Button>
        </FieldGroup>
      </form>
    </Page>
  );
}

export function Welcome() {
  const email = sessionStorage.getItem("spectarum-demo-signup");
  return (
    <Page title="Welcome" heading="Welcome aboard">
      <p role="status">
        {email ? `Your account for ${email} is ready.` : "Your account is ready."}
      </p>
    </Page>
  );
}
