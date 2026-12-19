import { api, fieldErrors, requireLogin, showServerErrors } from "./app.js";

requireLogin();

const form = document.getElementById("category");
const alert = form.querySelector(".alert");
const result = document.getElementById("result");
const errors = fieldErrors(form, { aria: false });

for (const name of ["name", "description", "image"]) {
  form.elements[name].addEventListener("input", () => errors.clear(name));
}

// Only the API validates here: every error on this page comes from the server.
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errors.clearAll();
  alert.hidden = true;
  result.textContent = "";
  const description = form.elements.description.value;
  const created = await api("POST", "/categories", {
    name: form.elements.name.value,
    description: description === "" ? null : description,
  });
  if (!created.ok) {
    showServerErrors(errors, created.data, alert);
    return;
  }
  const category = created.data.data;

  const [file] = form.elements.image.files;
  if (file) {
    const body = new FormData();
    body.append("image", file);
    const uploaded = await api("POST", `/categories/${category.id}/image`, body);
    if (!uploaded.ok) {
      // The category exists; the image is what failed.
      showServerErrors(errors, uploaded.data, alert);
      return;
    }
  }
  result.textContent = `Category "${category.name}" created.`;
  form.reset();
});
