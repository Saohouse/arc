"use client";

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

// Appearance is two independent settings on <html>, applied before first paint
// by the inline script in app/layout.tsx and remembered in localStorage:
//   data-skin  the overall design (styled in the "ARC SKINS" block of globals.css)
//   class      "light" or "dark", the mode within that design
export const SKINS = [
  { id: "simple", label: "Simple" },
  { id: "retro", label: "Retro" },
  { id: "neon", label: "Neon" },
  { id: "ghost", label: "Ghost" },
] as const;
type SkinId = (typeof SKINS)[number]["id"];

const SKIN_KEY = "arc-skin";
const MODE_KEY = "arc-theme";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function read() {
  const root = document.documentElement;
  return `${root.dataset.skin ?? "simple"}:${root.classList.contains("dark") ? "dark" : "light"}`;
}

function apply(skin: string, dark: boolean) {
  const root = document.documentElement;
  root.dataset.skin = skin;
  root.classList.toggle("dark", dark);
  root.classList.toggle("light", !dark);
  try {
    window.localStorage.setItem(SKIN_KEY, skin);
    window.localStorage.setItem(MODE_KEY, dark ? "dark" : "light");
  } catch {}
  listeners.forEach((listener) => listener());
}

/** The current appearance as "skin:mode", e.g. "ghost:dark". Updates when the user switches. */
export function useAppearance() {
  return useSyncExternalStore(subscribe, read, () => "simple:light");
}

/** Sidebar control: pick a skin, and light or dark within it. */
export function ThemeToggle() {
  const [skin, mode] = useAppearance().split(":") as [SkinId, string];
  const dark = mode === "dark";

  return (
    <div className="mb-2 space-y-1.5">
      <div className="flex items-center justify-between px-1">
        <span className="text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Skin</span>
        <button
          type="button"
          onClick={() => apply(skin, !dark)}
          title={dark ? "Switch to light mode" : "Switch to dark mode"}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
        >
          {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          {dark ? "Light" : "Dark"}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-1 rounded-lg border p-1">
        {SKINS.map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => apply(option.id, dark)}
            aria-pressed={skin === option.id}
            className={`rounded-md px-2 py-1.5 text-xs font-medium ${
              skin === option.id ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
