/** `order_items`, `order-items`, `orderItems` → `["order", "items"]`. */
export function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** `order-items` → `OrderItems`. */
export const pascal = (text: string) => words(text).map(capital).join("");

/** `order-items` → `orderItems`. `class` and `2fa` cannot name a constant: `resourceClass`. */
export function identifier(text: string, prefix = "resource"): string {
  const [first = "", ...rest] = words(text);
  // `APIKeys` starts as `apiKeys`, not `aPIKeys`.
  const start = /^[A-Z]+$/.test(first)
    ? first.toLowerCase()
    : first.charAt(0).toLowerCase() + first.slice(1);
  const name = start + rest.map(capital).join("");
  return /^[a-z]/.test(name) && !RESERVED.has(name) ? name : `${prefix}${capital(name)}`;
}

/** `categories` → `category`, `addresses` → `address`, `orderItems` → `orderItem`. */
export function singular(text: string): string {
  if (/(ss|us|is|news|series)$/i.test(text)) return text;
  if (/ies$/i.test(text)) return text.replace(/ies$/i, "y");
  if (/(ss|sh|ch|x|z|us)es$/i.test(text)) return text.slice(0, -2);
  return text.replace(/s$/i, "");
}

const RESERVED = new Set(
  "arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield".split(
    " ",
  ),
);
