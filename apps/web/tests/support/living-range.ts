import type { StillFile } from "../../src/components/living-range/stills";

export function mapStills(address: (file: StillFile) => string): Record<StillFile, string> {
  return {
    "dark-dawn-landscape": address("dark-dawn-landscape"),
    "dark-dawn-portrait": address("dark-dawn-portrait"),
    "dark-gold-landscape": address("dark-gold-landscape"),
    "dark-gold-portrait": address("dark-gold-portrait"),
    "dark-night-landscape": address("dark-night-landscape"),
    "dark-night-portrait": address("dark-night-portrait"),
    "dark-sunrise-landscape": address("dark-sunrise-landscape"),
    "dark-sunrise-portrait": address("dark-sunrise-portrait"),
    "light-dawn-landscape": address("light-dawn-landscape"),
    "light-dawn-portrait": address("light-dawn-portrait"),
    "light-gold-landscape": address("light-gold-landscape"),
    "light-gold-portrait": address("light-gold-portrait"),
    "light-morning-landscape": address("light-morning-landscape"),
    "light-morning-portrait": address("light-morning-portrait"),
    "light-night-landscape": address("light-night-landscape"),
    "light-night-portrait": address("light-night-portrait"),
    "light-sunrise-landscape": address("light-sunrise-landscape"),
    "light-sunrise-portrait": address("light-sunrise-portrait"),
  };
}
