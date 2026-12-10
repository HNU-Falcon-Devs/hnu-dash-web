import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Revised foundation palette; source values, not rendered contrast.
const approved = {
  "brand-text": ["#6D28D9", "#C4B5FD"],
  "brand-soft": ["#EDE9FE", "#2D2246"],
  "primary": ["#6D28D9", "#7C3AED"],
  "on-primary": ["#FFFFFF", "#FFFFFF"],
  "secondary": ["#5B21B6", "#C4B5FD"],
  "on-secondary": ["#FFFFFF", "#16151D"],
  "accent": ["#8B5CF6", "#A78BFA"],
  "on-accent": ["#000000", "#16151D"],
  "background": ["#FAFAFC", "#121216"],
  "surface": ["#FFFFFF", "#1B1A22"],
  "elevated": ["#F3F2F8", "#252330"],
  "foreground": ["#16151D", "#F4F3F8"],
  "muted": ["#5B586B", "#A29FB3"],
  "border": ["#E4E2EE", "#2E2C3B"],
  "control": ["#787587", "#807C92"],
  "focus": ["#6D28D9", "#A78BFA"],
  "success-bg": ["#E6F3E9", "#203E2C"],
  "success-fg": ["#14633A", "#9CE5B3"],
  "info-bg": ["#E6F4FB", "#193647"],
  "info-fg": ["#075B86", "#98D8F7"],
  "warning-bg": ["#FFF4CE", "#392E17"],
  "warning-fg": ["#825A00", "#F3D37A"],
  "error-bg": ["#FDEBEC", "#48252A"],
  "error-fg": ["#A52A31", "#FFB4B8"]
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

describe("revised foundation palette", () => {
  it("uses identical dark tokens before hydration when the system is dark", () => {
    const fallback = css.match(/:root:not\(\[data-dash-theme\]\)\s*\{([^}]+)\}/)?.[1];
    expect(fallback).toBeDefined();
    for (const [name, pair] of Object.entries(approved)) {
      expect(fallback).toContain("--dash-" + name + ": " + pair[1] + ";");
    }
  });
  it.each([0, 1] as const)("retains exact semantic tokens in mode %s", mode => {
    expect(blocks[mode]).toBeDefined();
    for (const [name, pair] of Object.entries(approved)) {
      expect(blocks[mode]).toContain("--dash-" + name + ": " + pair[mode] + ";");
    }
  });
  it.each([0, 1] as const)("checks approved text and neutral-surface control contrast in mode %s", mode => {
    const color = (name: keyof typeof approved) => approved[name][mode];
    for (const surface of ["background", "surface", "elevated"] as const) {
      for (const foreground of ["foreground", "muted", "brand-text", "secondary"] as const) {
        expect(contrast(color(foreground), color(surface))).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(color("control"), color(surface))).toBeGreaterThanOrEqual(3);
      expect(contrast(color("focus"), color(surface))).toBeGreaterThanOrEqual(3);
    }
    for (const [a, b] of [["primary", "on-primary"], ["secondary", "on-secondary"], ["accent", "on-accent"], ["brand-soft", "brand-text"],
      ["success-bg", "success-fg"], ["info-bg", "info-fg"], ["warning-bg", "warning-fg"], ["error-bg", "error-fg"]] as const) {
      expect(contrast(color(a), color(b))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
