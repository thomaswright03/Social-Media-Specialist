import { describe, expect, it } from "vitest";
import { freshHookCheck, HOOK_MEMORY_DAYS, repeatedHook } from "../src/pipeline/gates.ts";

describe("fresh hooks (the eval, 2026-12-24)", () => {
  const recent = ["Can 1 ball really become 200?", "Which colour fills the circle? Watch it pack solid.", "Will the ball escape all six rings before the counter hits zero?"];
  it("refuses the same hook with new numbers or a few new words", () => {
    expect(repeatedHook("Can one ball become 300?", recent)).toBe(recent[0]);
    expect(repeatedHook("Can 1 ball really become 300 just by getting bitten?", recent)).toBe(recent[0]);
    expect(repeatedHook("Which colour will fill the whole circle?", recent)).toBe(recent[1]);
  });
  it("lets a different question through", () => {
    expect(repeatedHook("Send this to the friend who said it would never fill.", recent)).toBeNull();
    expect(repeatedHook("How many crushes until the screen is solid white?", recent)).toBeNull();
    expect(repeatedHook("Go", recent)).toBeNull();
  });
  it("is a check that names the repeat, and passes with no recent hooks", () => {
    expect(HOOK_MEMORY_DAYS).toBe(14);
    const c = freshHookCheck(["CAN ONE BALL BECOME 250?"], recent);
    expect(c.passed).toBe(false);
    expect(c.detail).toMatch(/repeats "Can 1 ball really become 200\?"/);
    expect(freshHookCheck(["Can one ball become 250?"], []).passed).toBe(true);
  });
});
