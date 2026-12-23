import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { getDocumentAsync } from "expo-document-picker";
import { launchImageLibraryAsync } from "expo-image-picker";
import { useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { Button, Checkbox, Field, FieldError, styles } from "./ui";

const TOPICS = ["Sales", "Support", "Press"] as const;
const FIRST_DAY = new Date(2024, 0, 1);
const LAST_DAY = new Date(2030, 11, 31);

type Errors = Partial<Record<"day" | "time" | "guests" | "colour", string>>;

const two = (n: number) => String(n).padStart(2, "0");
const dayOf = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
const timeOf = (at: Date) => `${two(at.getHours())}:${two(at.getMinutes())}`;

/** Opens Android's own date or time dialog: what was picked, or nothing when it is cancelled. */
function ask(mode: "date" | "time", value: Date, bounded = false): Promise<Date | undefined> {
  return new Promise((done) => {
    DateTimePickerAndroid.open({
      mode,
      value,
      ...(bounded && { minimumDate: FIRST_DAY, maximumDate: LAST_DAY }),
      onValueChange: (_, picked) => done(picked),
      onDismiss: () => done(undefined),
    });
  });
}

/** A field that opens a picker: a button that shows what was picked, its error below it. */
function Picker(props: {
  id: string;
  label: string;
  value: string | undefined;
  placeholder: string;
  error?: string | undefined;
  onPress(): void;
}) {
  const shown = props.value ?? props.placeholder;
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{props.label}</Text>
      <Pressable
        testID={props.id}
        accessibilityRole="button"
        accessibilityLabel={shown}
        style={styles.input}
        onPress={props.onPress}
      >
        <Text>{shown}</Text>
      </Pressable>
      <FieldError id={props.id} error={props.error} />
    </View>
  );
}

/**
 * "Book a visit": the pickers of the system (date, time, both in turn, a document, a photo), a
 * number, a phone, topics to tick, a colour and a switch. It sends nothing: once booked, it lists
 * what it was given.
 */
export function VisitScreen() {
  const [day, setDay] = useState<Date>();
  const [time, setTime] = useState<Date>();
  const [reminder, setReminder] = useState<Date>();
  const [guests, setGuests] = useState("");
  const [phone, setPhone] = useState("");
  const [topics, setTopics] = useState<readonly string[]>([]);
  const [colour, setColour] = useState("");
  const [newsletter, setNewsletter] = useState(false);
  const [brief, setBrief] = useState<string>();
  const [photo, setPhoto] = useState<string>();
  const [errors, setErrors] = useState<Errors>({});
  const [booked, setBooked] = useState(false);

  if (booked) {
    const lines = {
      day: day && dayOf(day),
      time: time && timeOf(time),
      reminder: reminder && `${dayOf(reminder)}T${timeOf(reminder)}`,
      guests,
      phone,
      topics: [...topics].sort().join(", "),
      colour,
      newsletter: newsletter ? "yes" : "no",
      brief,
      photo,
    };
    return (
      <View>
        <Text testID="success" style={styles.success}>
          Visit booked
        </Text>
        {Object.entries(lines).map(([key, value]) => (
          <Text key={key}>{`${key}: ${value ?? ""}`}</Text>
        ))}
      </View>
    );
  }

  const pickReminder = async () => {
    const date = await ask("date", reminder ?? new Date(), true);
    const both = date && (await ask("time", date));
    if (both) setReminder(both);
  };
  const pickBrief = async () => {
    const { assets } = await getDocumentAsync({ type: "application/pdf" });
    const [file] = assets ?? [];
    if (file) setBrief(`${file.name}, ${file.size} bytes`);
  };
  const pickPhoto = async () => {
    const { assets } = await launchImageLibraryAsync({ mediaTypes: ["images"] });
    const [picture] = assets ?? [];
    if (picture) setPhoto(`${picture.fileSize} bytes`);
  };

  const submit = () => {
    const found: Errors = {};
    if (!day) found.day = "Pick a day";
    if (!time) found.time = "Pick a time";
    if (guests === "") found.guests = "Enter how many guests";
    else if (!/^-?\d+$/.test(guests)) found.guests = "Enter a whole number";
    else if (Number(guests) < 1) found.guests = "Bring 1 guest or more";
    else if (Number(guests) > 20) found.guests = "Bring 20 guests or fewer";
    if (colour !== "" && !/^#[0-9a-f]{6}$/i.test(colour)) found.colour = "Use #rrggbb";
    setErrors(found);
    if (Object.keys(found).length === 0) setBooked(true);
  };

  return (
    <View>
      <Text style={styles.title}>Book your visit</Text>
      <Picker
        id="day"
        label="Day"
        value={day && dayOf(day)}
        placeholder="Choose a day"
        error={errors.day}
        onPress={() => void ask("date", day ?? new Date(), true).then((at) => at && setDay(at))}
      />
      <Picker
        id="time"
        label="Time"
        value={time && timeOf(time)}
        placeholder="Choose a time"
        error={errors.time}
        onPress={() => void ask("time", time ?? new Date()).then((at) => at && setTime(at))}
      />
      <Picker
        id="reminder"
        label="Reminder"
        value={reminder && `${dayOf(reminder)} ${timeOf(reminder)}`}
        placeholder="Choose a day and time"
        onPress={() => void pickReminder()}
      />
      <Field
        id="guests"
        label="Guests"
        value={guests}
        onChange={setGuests}
        error={errors.guests}
        input={{ keyboardType: "numeric" }}
      />
      <Field
        id="phone"
        label="Phone"
        value={phone}
        onChange={setPhone}
        input={{ keyboardType: "phone-pad" }}
      />
      <Text style={styles.label}>Topics</Text>
      <View testID="topics" style={styles.field}>
        {TOPICS.map((topic) => (
          <Checkbox
            key={topic}
            id={`topics-${topic.toLowerCase()}`}
            label={topic}
            checked={topics.includes(topic)}
            onChange={(on) =>
              setTopics(on ? [...topics, topic] : topics.filter((t) => t !== topic))
            }
          />
        ))}
      </View>
      <Field
        id="colour"
        label="Colour"
        value={colour}
        onChange={setColour}
        error={errors.colour}
        input={{ placeholder: "#rrggbb" }}
      />
      <View style={styles.option}>
        <Switch
          testID="newsletter"
          accessibilityLabel="Newsletter"
          style={styles.switch}
          value={newsletter}
          onValueChange={setNewsletter}
        />
        <Text>Newsletter</Text>
      </View>
      <Picker
        id="brief"
        label="Brief"
        value={brief}
        placeholder="Choose a PDF"
        onPress={() => void pickBrief()}
      />
      <Picker
        id="photo"
        label="Photo"
        value={photo}
        placeholder="Choose a photo"
        onPress={() => void pickPhoto()}
      />
      <Button id="submit" label="Book" onPress={submit} />
    </View>
  );
}
