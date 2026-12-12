import { describe, it, expect } from "vitest";
// @ts-ignore - plain JS config
import config from "../tailwind.config.js";

// The app uses numbered shades (bg-amber-500, text-amber-700, bg-pink-50 ...).
// Defining a colour name as a plain string deletes that whole palette, which
// once left the seller's "Mark Shipped" button with no background at all.
describe("tailwind palette", () => {
  const colors = config.theme.extend.colors;
  it.each(["amber", "pink", "purple", "teal", "lime"])("%s keeps its numbered shades and a DEFAULT", (name) => {
    expect(typeof colors[name]).toBe("object");
    expect(colors[name].DEFAULT).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(colors[name][500]).toBeTruthy();
  });
  it("covers every numbered shade the app actually uses", () => {
    for (const [c, s] of [["amber", 50], ["amber", 100], ["amber", 200], ["amber", 500], ["amber", 600], ["amber", 700], ["pink", 50], ["pink", 200], ["pink", 600]] as const) {
      expect(colors[c][s], `${c}-${s}`).toBeTruthy();
    }
  });
});
