import { DirectionProvider } from "@base-ui/react/direction-provider";
import { createContext, useContext, useEffect, useState } from "react";

// Light, dark or the system's: the choice kept in localStorage, the result a `dark` class on
// <html>. And the text direction, left to right or right to left, as `dir` on <html>, for
// checking the layout in RTL. index.html applies both before the first paint, so pages do not
// flash. (next-themes does the theme with a <script> it renders, which React 19 warns about.)

export type Theme = "light" | "dark" | "system";
export type Direction = "ltr" | "rtl";
const THEME = "theme";
const DIRECTION = "dir";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

interface Appearance {
  theme: Theme;
  resolved: "light" | "dark";
  setTheme: (theme: Theme) => void;
  direction: Direction;
  setDirection: (direction: Direction) => void;
}

const Context = createContext<Appearance>({
  theme: "system",
  resolved: "light",
  setTheme: () => {},
  direction: "ltr",
  setDirection: () => {},
});

function readTheme(): Theme {
  const saved = localStorage.getItem(THEME);
  return saved === "light" || saved === "dark" ? saved : "system";
}

const readDirection = (): Direction => (localStorage.getItem(DIRECTION) === "rtl" ? "rtl" : "ltr");

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readTheme);
  const [direction, setDirectionState] = useState<Direction>(readDirection);
  const [systemDark, setSystemDark] = useState(() => media().matches);

  useEffect(() => {
    const list = media();
    const onChange = () => setSystemDark(list.matches);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, []);

  const resolved = theme === "system" ? (systemDark ? "dark" : "light") : theme;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolved === "dark");
    document.documentElement.style.colorScheme = resolved;
  }, [resolved]);

  useEffect(() => {
    document.documentElement.dir = direction;
  }, [direction]);

  const value: Appearance = {
    theme,
    resolved,
    setTheme: (next) => {
      localStorage.setItem(THEME, next);
      setThemeState(next);
    },
    direction,
    setDirection: (next) => {
      localStorage.setItem(DIRECTION, next);
      setDirectionState(next);
    },
  };
  // Base UI places popups and reads arrow keys by the direction it is given.
  return (
    <Context.Provider value={value}>
      <DirectionProvider direction={direction}>{children}</DirectionProvider>
    </Context.Provider>
  );
}

export const useTheme = () => useContext(Context);
