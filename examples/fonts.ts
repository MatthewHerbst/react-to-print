const SCRIPT_LOADED_FONT_FAMILY = "InterLoadedByScript";
const SCRIPT_LOADED_FONT_SOURCE = `url("./fonts/Inter-Thin.woff2") format("woff2")`;

// Fonts loaded with the FontFace API (as many font loaders do) live only on the page's
// `document.fonts`. They are not part of any stylesheet, so they are not copied into the print
// iframe: pass them in the `fonts` option to print them. `.fontLoadedByScript` uses this family.
document.fonts.add(new FontFace(SCRIPT_LOADED_FONT_FAMILY, SCRIPT_LOADED_FONT_SOURCE, {
  style: "normal",
  weight: "100",
}));

export const CUSTOM_FONTS = [
  {
    family: "Inter",
    style: "normal",
    weight: "100",
    source: `url("./fonts/Inter-Thin.woff2") format("woff2")`,
  },
  {
    family: "Inter",
    style: "italic",
    weight: "900",
    source: `url("./fonts/Inter-BlackItalic.woff2") format("woff2")`,
  },
  {
    family: SCRIPT_LOADED_FONT_FAMILY,
    style: "normal",
    weight: "100",
    source: SCRIPT_LOADED_FONT_SOURCE,
  },
]
