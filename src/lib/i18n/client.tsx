"use client";

import * as React from "react";
import { makeT, type Locale, type MessageKey, type TFunction } from "./index";

interface Ctx {
  locale: Locale;
  t: TFunction;
}
const I18nContext = React.createContext<Ctx | null>(null);

export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Record<MessageKey, string>; children: React.ReactNode }) {
  const value = React.useMemo(() => ({ locale, t: makeT(messages) }), [locale, messages]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useT(): Ctx {
  const ctx = React.useContext(I18nContext);
  if (!ctx) throw new Error("useT phải được dùng bên trong <I18nProvider>");
  return ctx;
}
