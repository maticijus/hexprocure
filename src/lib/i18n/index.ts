import { en, type MessageKey } from "./en";

export type { MessageKey };

type Locale = Partial<Record<MessageKey, string>>;

// Register a locale here: one import plus one entry, e.g. `pirate`.
export const locales: Record<string, Locale> = { en };

// The browser cannot read HEXPROCURE_LOCALE; LocaleProvider copies it here during render.
let browserLocale = "en";
export function setBrowserLocale(locale: string): void {
  browserLocale = locale;
}

function activeLocale(): Locale {
  const name = typeof window === "undefined" ? process.env.HEXPROCURE_LOCALE : browserLocale;
  return locales[name ?? "en"] ?? en;
}

export function currentLocaleName(): string {
  const name = process.env.HEXPROCURE_LOCALE ?? "en";
  return name in locales ? name : "en";
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const template = activeLocale()[key] ?? en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

type EnumGroup = "status" | "role" | "kind" | "cadence" | "entity" | "qboStatus";

export function hasEnumLabel(group: EnumGroup, value: string): boolean {
  return `${group}.${value}` in en;
}

/** Label for a database enum value; unknown values are shown as they are. */
export function enumLabel(group: EnumGroup, value: string): string {
  return hasEnumLabel(group, value) ? t(`${group}.${value}` as MessageKey) : value;
}
