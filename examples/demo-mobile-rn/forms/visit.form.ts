import {
  color,
  date,
  datetime,
  file,
  formSpec,
  multiselect,
  number,
  phone,
  time,
  toggle,
} from "@spectarum/ui";

/**
 * "Book a visit": the kinds of field the signup form does not have. The day, time and reminder
 * open Android's own pickers in the React Native app and Flutter's in the Flutter app; the brief
 * and the photo open the system's file and photo pickers. The same spec drives both apps.
 */
export const visitForm = formSpec({
  name: "visit form",
  fields: {
    day: date().required().min("2024-01-01").max("2030-12-31"),
    time: time().required(),
    reminder: datetime().min("2024-01-01T00:00").max("2030-12-31T23:59"),
    guests: number().required().min(1).max(20),
    phone: phone(),
    topics: multiselect().options(["Sales", "Support", "Press"]),
    colour: color(),
    newsletter: toggle(),
    brief: file().accept(["application/pdf"]),
    photo: file().accept(["image/png"]),
  },
  open: { name: "Book a visit" },
  submit: { name: "Book" },
  success: { text: "Visit booked" },
});
