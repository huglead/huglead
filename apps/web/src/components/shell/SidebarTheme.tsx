"use client";

import { ComputerDesktopIcon, MoonIcon, SunIcon } from "@heroicons/react/24/outline";
import { type IconRadioOption, IconRadios } from "@huglead/ui";
import { useTheme } from "../../hooks/useTheme";
import type { Theme } from "../../lib/theme";

const THEME_OPTIONS: ReadonlyArray<IconRadioOption<Theme>> = [
  { icon: ComputerDesktopIcon, label: "System", value: "system" },
  { icon: SunIcon, label: "Light", value: "light" },
  { icon: MoonIcon, label: "Dark", value: "dark" },
];

export function SidebarTheme() {
  const { setTheme, theme } = useTheme();

  return (
    <div className="flex min-h-9 items-center gap-2.5 px-2.5 text-sm/5 text-fg pointer-coarse:min-h-11">
      <span aria-hidden="true">Theme</span>
      <IconRadios
        className="ml-auto"
        label="Theme"
        onValueChange={setTheme}
        options={THEME_OPTIONS}
        value={theme}
      />
    </div>
  );
}
