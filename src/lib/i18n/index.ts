import { vi, type MessageKey } from "./vi";
import { en } from "./en";

export type { MessageKey };
export const LOCALES = ["vi", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "vi";
export const LOCALE_COOKIE = "sbb_locale";

export function isLocale(value: unknown): value is Locale {
  return value === "vi" || value === "en";
}

/** Từ điển đã gộp cho một ngôn ngữ (khóa thiếu rơi về tiếng Việt). */
export function messagesFor(locale: Locale): Record<MessageKey, string> {
  return locale === "vi" ? { ...vi } : ({ ...vi, ...en } as Record<MessageKey, string>);
}

export type TFunction = (key: MessageKey, params?: Record<string, string | number>) => string;

export function makeT(messages: Record<MessageKey, string>): TFunction {
  return (key, params) => {
    const template = messages[key] ?? key;
    return params ? template.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`)) : template;
  };
}

export function intlLocale(locale: Locale): string {
  return locale === "vi" ? "vi-VN" : "en-US";
}
