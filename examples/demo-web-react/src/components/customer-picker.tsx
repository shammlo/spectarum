import { useEffect, useRef, useState } from "react";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { api } from "@/lib/api";

// Picks a customer by searching the API as you type (`/customers?search=`), a moment after
// typing stops: the list is the server's results, not a filter of a list loaded up front.
// An older search that answers late is ignored.

export interface CustomerOption {
  id: number;
  name: string;
  email: string;
}

export function CustomerPicker({
  id,
  value,
  onChange,
  invalid,
}: {
  id: string;
  value: CustomerOption | null;
  onChange: (customer: CustomerOption | null) => void;
  invalid?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CustomerOption[]>([]);
  const [searching, setSearching] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    const text = query.trim();
    if (text === "" || text === value?.name) {
      setSearching(false);
      return;
    }
    setSearching(true);
    const ticket = ++latest.current;
    const timer = setTimeout(async () => {
      const response = await api(
        "GET",
        `/customers?search=${encodeURIComponent(text)}&page_size=8`,
      );
      if (ticket !== latest.current) return;
      setResults(response.ok ? response.data.data : []);
      setSearching(false);
    }, 250);
    return () => clearTimeout(timer);
  }, [query, value]);

  // The picked customer stays an item, so the input can show it.
  const items = value && !results.some((c) => c.id === value.id) ? [...results, value] : results;
  const text = query.trim();
  const status = searching
    ? "Searching…"
    : text === "" || text === value?.name
      ? "Type a name, email or city."
      : results.length === 0
        ? `No customer matches "${text}".`
        : null;

  return (
    <Combobox
      items={items}
      filter={null}
      value={value}
      onValueChange={(next: CustomerOption | null) => onChange(next)}
      onInputValueChange={(next) => setQuery(next)}
      itemToStringLabel={(customer: CustomerOption) => customer.name}
      isItemEqualToValue={(a: CustomerOption, b: CustomerOption) => a.id === b.id}
    >
      <ComboboxInput id={id} placeholder="Search customers" aria-invalid={invalid} />
      <ComboboxContent aria-busy={searching || undefined}>
        {status && (
          <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
            {status}
          </p>
        )}
        <ComboboxEmpty />
        <ComboboxList>
          {(customer: CustomerOption) => (
            <ComboboxItem key={customer.id} value={customer}>
              <span className="flex-1">{customer.name}</span>
              <span className="text-xs text-muted-foreground">{customer.email}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
