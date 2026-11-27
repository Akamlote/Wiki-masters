import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_THEME_ID, THEMES, THEME_IDS } from "./themes.js";

test("the account theme catalog contains thirty distinct, named color palettes", () => {
  assert.equal(THEMES.length, 30);
  assert.equal(THEME_IDS.size, 30);
  assert.equal(DEFAULT_THEME_ID, "violet");
  assert.ok(THEMES.every((theme) => theme.name && /^#[0-9a-f]{6}$/i.test(theme.color) && /^#[0-9a-f]{6}$/i.test(theme.deep)));
  assert.equal(new Set(THEMES.map((theme) => theme.color)).size, 30);
});
