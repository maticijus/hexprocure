import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { locales, t, type MessageKey } from "./index";
import { en } from "./en";

const hello = "test.hello" as MessageKey;

describe("t", () => {
  beforeEach(() => {
    locales.test = { "nav.requisitions": "Reqs (test)", [hello]: "Hello {name}, {n} items" };
  });

  afterEach(() => {
    delete locales.test;
    delete process.env.HEXPROCURE_LOCALE;
  });

  it("returns the English string by default", () => {
    expect(t("nav.requisitions")).toBe(en["nav.requisitions"]);
  });

  it("interpolates {name} placeholders", () => {
    process.env.HEXPROCURE_LOCALE = "test";
    expect(t(hello, { name: "Ada", n: 3 })).toBe("Hello Ada, 3 items");
  });

  it("leaves unknown placeholders untouched", () => {
    process.env.HEXPROCURE_LOCALE = "test";
    expect(t(hello, { name: "Ada" })).toBe("Hello Ada, {n} items");
  });

  it("falls back to English for an unknown locale", () => {
    process.env.HEXPROCURE_LOCALE = "xx";
    expect(t("nav.requisitions")).toBe(en["nav.requisitions"]);
  });

  it("falls back to English for a key missing in the active locale", () => {
    process.env.HEXPROCURE_LOCALE = "test";
    expect(t("nav.requisitions")).toBe("Reqs (test)");
    expect(t("nav.dashboard")).toBe(en["nav.dashboard"]);
  });
});
