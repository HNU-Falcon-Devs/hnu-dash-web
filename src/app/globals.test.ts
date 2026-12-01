import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Approved v0.1 contract; this checks source, not rendered contrast.
const approved = {
  "primary": [
    "#156438",
    "#7CD8A1"
  ],
  "on-primary": [
    "#FFFFFF",
    "#10291C"
  ],
  "secondary": [
    "#0D6490",
    "#78C8F0"
  ],
  "on-secondary": [
    "#FFFFFF",
    "#10222D"
  ],
  "accent": [
    "#F4D64D",
    "#E8CD65"
  ],
  "on-accent": [
    "#332900",
    "#332900"
  ],
  "background": [
    "#F5F7F5",
    "#131A16"
  ],
  "surface": [
    "#FFFFFF",
    "#1B241E"
  ],
  "elevated": [
    "#EAF0EB",
    "#253129"
  ],
  "foreground": [
    "#19241E",
    "#E7EEE9"
  ],
  "muted": [
    "#52635A",
    "#AABAB0"
  ],
  "border": [
    "#D5DED7",
    "#35453A"
  ],
  "control": [
    "#78877E",
    "#75877B"
  ],
  "focus": [
    "#0D6490",
    "#78C8F0"
  ],
  "success-bg": [
    "#E6F3E9",
    "#203E2C"
  ],
  "success-fg": [
    "#14633A",
    "#9CE5B3"
  ],
  "info-bg": [
    "#E6F4FB",
    "#193647"
  ],
  "info-fg": [
    "#075B86",
    "#98D8F7"
  ],
  "warning-bg": [
    "#FFF4CE",
    "#392E17"
  ],
  "warning-fg": [
    "#825A00",
    "#F3D37A"
  ],
  "error-bg": [
    "#FDEBEC",
    "#48252A"
  ],
  "error-fg": [
    "#A52A31",
    "#FFB4B8"
  ]
} as const;
const css = readFileSync("src/app/globals.css", "utf8");
const blocks = [css.match(/:root\s*\{([^}]+)\}/)?.[1], css.match(/\.dark\s*\{([^}]+)\}/)?.[1]];

function luminance(hex: string) {
  const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
function contrast(a: string, b: string) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

describe("approved foundation palette", () => {
  it.each([0, 1] as const)("retains exact semantic tokens in mode %s", mode => {
    expect(blocks[mode]).toBeDefined();
    for (const [name, pair] of Object.entries(approved)) {
      expect(blocks[mode]).toContain("--dash-" + name + ": " + pair[mode] + ";");
    }
  });
  it.each([0, 1] as const)("checks approved text and neutral-surface control contrast in mode %s", mode => {
    const color = (name: keyof typeof approved) => approved[name][mode];
    for (const surface of ["background", "surface", "elevated"] as const) {
      for (const foreground of ["foreground", "muted", "primary", "secondary"] as const) {
        expect(contrast(color(foreground), color(surface))).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(color("control"), color(surface))).toBeGreaterThanOrEqual(3);
      expect(contrast(color("focus"), color(surface))).toBeGreaterThanOrEqual(3);
    }
    for (const [a, b] of [["primary", "on-primary"], ["secondary", "on-secondary"], ["accent", "on-accent"],
      ["success-bg", "success-fg"], ["info-bg", "info-fg"], ["warning-bg", "warning-fg"], ["error-bg", "error-fg"]] as const) {
      expect(contrast(color(a), color(b))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
