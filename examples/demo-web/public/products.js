import { api, combobox, fieldErrors, requireLogin, showServerErrors } from "./app.js";

requireLogin();

// The same page creates a product (/app/products/new) and edits one (/app/products/:id/edit).
const editing = location.pathname.match(/^\/app\/products\/(\d+)\/edit$/)?.[1];

const form = document.getElementById("product");
const alert = form.querySelector(".alert");
const result = document.getElementById("result");
const errors = fieldErrors(form, { aria: true });
const category = combobox(document.getElementById("category"), "Choose a category");

const categories = await api("GET", "/categories/all");
if (categories.ok) {
  category.setOptions(categories.data.map((c) => ({ value: c.id, label: c.name })));
}

if (editing) {
  const loaded = await api("GET", `/products/${editing}`);
  if (loaded.ok) {
    const product = loaded.data.data;
    for (const name of ["name", "sku", "price", "stock", "status"]) {
      form.elements[name].value = product[name] ?? "";
    }
    category.select(product.category_id);
  } else {
    alert.hidden = false;
    alert.textContent = "This product could not be loaded.";
  }
}

for (const name of ["name", "sku", "price", "stock"]) {
  form.elements[name].addEventListener("input", () => errors.clear(name));
}
document.getElementById("category").addEventListener("change", () => errors.clear("category"));

/** The checks the page makes before sending: required fields only, the API checks the rest. */
function checkRequired(values) {
  let ok = true;
  for (const [name, label] of [
    ["name", "Name"],
    ["sku", "SKU"],
    ["price", "Price"],
  ]) {
    if (values[name] === "") {
      errors.show(name, `${label} is required.`);
      ok = false;
    }
  }
  if (values.category === undefined) {
    errors.show("category", "Choose a category.");
    ok = false;
  }
  return ok;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errors.clearAll();
  alert.hidden = true;
  result.textContent = "";
  const values = {
    name: form.elements.name.value.trim(),
    sku: form.elements.sku.value.trim(),
    price: form.elements.price.value,
    stock: form.elements.stock.value,
    category: category.value,
    status: form.elements.status.value,
  };
  if (!checkRequired(values)) return;

  const response = await api(
    editing ? "PATCH" : "POST",
    editing ? `/products/${editing}` : "/products",
    {
      name: values.name,
      sku: values.sku,
      price: Number(values.price),
      ...(values.stock !== "" && { stock: Number(values.stock) }),
      category_id: values.category,
      status: values.status,
    },
  );
  if (!response.ok) {
    showServerErrors(errors, response.data, alert, { category_id: "category" });
    return;
  }
  if (editing) {
    result.textContent = `Product "${response.data.data.name}" updated.`;
    return;
  }
  result.textContent = `Product "${response.data.data.name}" saved.`;
  form.reset();
  category.reset();
});
