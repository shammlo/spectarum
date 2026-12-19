import { createContext, useContext, useEffect, useState } from "react";
import { api, getToken } from "@/lib/api";

// The signed-in user and their permissions, read once by the app shell and shared with every
// page: the sidebar's user menu, the profile page, and the buttons each permission shows.
// (React Compiler memoizes the context value: no useMemo needed.)

export interface Me {
  id: number;
  name: string;
  email: string;
  role: string | null;
  avatar_url: string | null;
  permissions: string[];
}

interface MeContext {
  me: Me | null;
  /** Whether the user holds every permission named. False until they are loaded. */
  can: (...permissions: string[]) => boolean;
  /** Reads the user again, after they change their profile or avatar. */
  reload: () => Promise<void>;
}

const Context = createContext<MeContext>({ me: null, can: () => false, reload: async () => {} });

async function readMe(): Promise<Me | null> {
  if (!getToken()) return null;
  const response = await api<{ data: Me }>("GET", "/auth/me");
  return response.ok ? response.data.data : null;
}

export function MeProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    void readMe().then(setMe);
  }, []);

  const held = new Set(me?.permissions ?? []);
  const value: MeContext = {
    me,
    can: (...needed) => needed.every((p) => held.has(p)),
    reload: async () => setMe(await readMe()),
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useMe = () => useContext(Context);

/** Up to two initials of a name, for an avatar without a picture. */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
