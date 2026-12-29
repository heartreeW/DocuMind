import words from "./languages.json";
export const locales = ["zh-CN", "en", "ja", "fr", "it", "de", "zh-TW"];
export const names = [
  "简体中文",
  "English",
  "日本語",
  "Français",
  "Italiano",
  "Deutsch",
  "繁體中文",
];
export function translate(lang: number) {
  return (k: string) =>
    k === "uiLocale"
      ? locales[lang]
      : ((words as Record<string, string[]>)[k]?.[lang] ?? k);
}
