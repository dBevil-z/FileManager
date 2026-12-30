import { useSyncExternalStore } from "react";
import zhCN from "./locales/zh-CN.json";
import en from "./locales/en.json";

type Resource = {
  locale: string;
  name: string;
  fallback: string;
  complete: boolean;
  messages: Record<string, string>;
};
declare const __LANGUAGE_OPTIONS__: readonly {
  locale: string;
  name: string;
  label: string;
}[];
export const languageOptions = __LANGUAGE_OPTIONS__;
export const languageResources: Record<string, Resource> = {
  [zhCN.locale]: zhCN,
  [en.locale]: en,
};
const catalogs = import.meta.glob<Resource>(
  ["./locales/*.json", "!./locales/zh-CN.json", "!./locales/en.json"],
  { import: "default" },
);
let currentLanguage = zhCN.locale;
let languageRequest = 0;
const listeners = new Set<() => void>();
function resourceFor(language: string): Resource {
  return typeof language === "string" &&
    Object.hasOwn(languageResources, language)
    ? languageResources[language]
    : zhCN;
}
export async function setLanguage(language: string) {
  const request = ++languageRequest;
  let next = resourceFor(language).locale;
  if (typeof language === "string" && next !== language) {
    const load = catalogs[`./locales/${language}.json`];
    if (load) {
      try {
        const resource = await load();
        languageResources[language] = resource;
        next = resource.locale;
      } catch (error) {
        console.warn("Could not load language", language, error);
        next = en.locale;
      }
      // A later choice wins, even if it selected the already active language.
      if (request !== languageRequest) return;
    }
  }
  if (currentLanguage === next) return;
  currentLanguage = next;
  if (typeof document !== "undefined") document.documentElement.lang = next;
  listeners.forEach((listener) => listener());
}
export function getLocale() {
  return currentLanguage;
}
export function useLanguage() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getLocale);
}
export function translate(key: string, language: string, ...values: unknown[]) {
  const trimmed = key.trim();
  if (!trimmed) return key;
  const resource = resourceFor(language);
  const translated =
    resource === zhCN || !Object.hasOwn(en.messages, trimmed)
      ? trimmed
      : resource.messages[trimmed] || languageResources.en.messages[trimmed];
  const leading = key.match(/^\s*/)?.[0] || "";
  const trailing = key.match(/\s*$/)?.[0] || "";
  // Substitution happens once: file names and user text are never interpreted as messages.
  return (
    leading +
    translated.replace(/\{(\d+)\}/g, (match, index) =>
      Number(index) < values.length
        ? String(values[Number(index)] ?? "")
        : match,
    ) +
    trailing
  );
}
export function t(key: string, ...values: unknown[]) {
  return translate(key, currentLanguage, ...values);
}
