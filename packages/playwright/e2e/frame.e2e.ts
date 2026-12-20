import { expect, test } from "@playwright/test";
import { formSpec, select, text } from "@spectarum/ui";
import { FormError, formSuite, openForm } from "../src/forms/index.js";
import { register } from "../src/index.js";
import { ORIGIN, serve } from "./serve.js";

// A checkout page with its payment form in an iframe, as payment providers embed theirs. The form
// checks its fields and shows the errors inside the frame; its card type is a custom list that
// opens inside the frame too. Once paid, the page around the frame says so.

const PAYMENT = `
<form id="f" novalidate>
  <label for="holder">Cardholder</label><input id="holder"><p id="holder-err" hidden></p>
  <label for="card">Card number</label><input id="card" inputmode="numeric"><p id="card-err" hidden></p>
  <span id="type-label">Card type</span>
  <button type="button" id="type" role="combobox" aria-labelledby="type-label" aria-controls="types" aria-expanded="false">Choose</button>
  <ul id="types" role="listbox" hidden>
    <li role="option" aria-selected="false">Visa</li>
    <li role="option" aria-selected="false">Mastercard</li>
  </ul>
  <button type="submit">Pay</button>
</form>
<script>
  const [form, holder, card, type, types] = ["f", "holder", "card", "type", "types"].map((id) => document.getElementById(id));
  type.onclick = () => { types.hidden = !types.hidden; type.setAttribute("aria-expanded", String(!types.hidden)); };
  for (const option of types.children) option.onclick = () => {
    for (const other of types.children) other.setAttribute("aria-selected", "false");
    option.setAttribute("aria-selected", "true");
    type.textContent = option.textContent;
    types.hidden = true;
    type.setAttribute("aria-expanded", "false");
  };
  const show = (id, message) => {
    const input = document.getElementById(id), error = document.getElementById(id + "-err");
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-errormessage", id + "-err");
    error.hidden = false;
    error.textContent = message;
  };
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    for (const id of ["holder", "card"]) {
      document.getElementById(id).removeAttribute("aria-invalid");
      document.getElementById(id + "-err").hidden = true;
    }
    let bad = false;
    if (!holder.value) { show("holder", "Enter the cardholder's name."); bad = true; }
    if (!/^\\d{16}$/.test(card.value)) { show("card", "Enter the 16 digits of the card."); bad = true; }
    if (type.textContent === "Choose") bad = true;
    if (bad) return;
    await fetch("/api/payments", { method: "POST", body: "{}" });
    window.parent.document.getElementById("done").textContent = "Payment received.";
  });
</script>`;

const pages = {
  "/checkout": `
<h1>Checkout</h1>
<iframe src="/payment" title="Secure payment" name="payment" style="width:400px;height:300px"></iframe>
<p id="done" role="status"></p>`,
  "/payment": PAYMENT,
  "/dialog": `
<h1>Order</h1>
<button id="open">Pay now</button>
<div role="dialog" aria-label="Pay" hidden><iframe src="/payment" title="Secure payment"></iframe></div>
<p id="done" role="status"></p>
<script>document.getElementById("open").onclick = () => { document.querySelector('[role="dialog"]').hidden = false; };</script>`,
};

const API = { "POST /api/payments": { status: 201, body: { id: 9 } } };

function paymentForm(path: string, extra: Partial<Parameters<typeof formSpec>[0]> = {}) {
  return formSpec({
    name: "payment form",
    url: `${ORIGIN}${path}`,
    frame: { title: "Secure payment" },
    fields: {
      holder: text({ locate: { label: "Cardholder" } }).required("Enter the cardholder's name."),
      card: text({ locate: { label: "Card number" } })
        .required("Enter the 16 digits of the card.")
        .pattern(/^\d{16}$/, "Enter the 16 digits of the card.")
        .value("4242424242424242"),
      type: select({ locate: { role: "combobox", name: "Card type" } }).options([
        "Visa",
        "Mastercard",
      ]),
    },
    submit: { name: "Pay" },
    success: {
      text: "Payment received.",
      response: { method: "POST", path: "/api/payments", status: 201 },
    },
    ...extra,
  });
}

// Every generated case of a form inside an iframe: fields, a list that opens in the frame,
// errors in the frame, success on the page around it.
register([
  formSuite(paymentForm("/checkout"), {
    beforeOpen: (page) => serve(page, pages, API),
    tags: ["forms"],
  }),
  formSuite(paymentForm("/dialog", { name: "dialog payment form", open: { name: "Pay now" } }), {
    beforeOpen: (page) => serve(page, pages, API),
    tags: ["forms"],
    generated: false,
    cases: [{ title: "pays from the dialog", set: {} }],
  }),
]);

test("finds the frame by a selector as well", async ({ page }) => {
  await serve(page, pages, API);
  const form = await openForm(page, paymentForm("/checkout", { frame: "iframe[name=payment]" }));
  await form.fill();
  await form.submit();
  await form.expectAccepted();
  await expect(page.getByRole("status")).toHaveText("Payment received.");
});

test("says so when the frame is not on the page", async ({ page }) => {
  await serve(page, pages, API);
  const spec = paymentForm("/checkout", { frame: { title: "Card details" }, timeout: 500 });
  await expect(openForm(page, spec)).rejects.toThrow(FormError);
  await expect(openForm(page, spec)).rejects.toThrow(
    'payment form › frame: no iframe getByTitle("Card details") on the page within 500 ms.',
  );
});

test("takes a selector or a locate, and names anything else", () => {
  expect(paymentForm("/checkout", { frame: "iframe#pay" }).frame).toEqual({
    selector: "iframe#pay",
  });
  // A form opened by a button is the dialog, unless it is in a frame: the frame is its document.
  expect(paymentForm("/dialog", { open: { name: "Pay now" } }).scope).toBeUndefined();
  expect(
    formSpec({ url: "/dialog", open: { name: "Pay now" }, fields: { holder: text() } }).scope,
  ).toEqual({ role: "dialog" });
  expect(() => paymentForm("/checkout", { frame: 3 as never })).toThrow(
    'frame: expected a selector, "iframe[name=payment]", or a locate such as { title: "Payment" }.',
  );
  expect(() => paymentForm("/checkout", { frame: "" })).toThrow("frame: the selector is empty.");
});
