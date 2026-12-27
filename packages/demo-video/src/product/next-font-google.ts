import { loadFont } from "@remotion/google-fonts/Geist";

interface FontOptions {
  subsets: ("cyrillic" | "latin" | "latin-ext")[];
  variable: `--${string}`;
  weight: "300" | ("300" | "400" | "500" | "600")[];
}

interface LoadedFont {
  className: string;
  style: { fontFamily: string };
  variable: string;
}

function loadGeist({ subsets, variable, weight }: FontOptions): LoadedFont {
  const weights = Array.isArray(weight) ? weight : [weight];
  const { fontFamily } = loadFont("normal", { subsets, weights });

  document.documentElement.style.setProperty(variable, fontFamily);
  return { className: "", style: { fontFamily }, variable };
}

export { loadGeist as Geist };
