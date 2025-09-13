export type Settings = { baseUrl: string; apiKey?: string; model: string };
const KEY = "gonka-demo:settings";

export function getDefaultSettings(): Settings {
  const prodBase = (import.meta as any).env?.VITE_DEFAULT_API_BASE_URL || "";
  const baseUrlDefault = prodBase || "mock:";
  return { baseUrl: baseUrlDefault, apiKey: "", model: "Qwen/Qwen3-235B-A22B-Instruct-2507-FP8" };
}

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "{}");
    const d = getDefaultSettings();
    return {
      baseUrl: s.baseUrl || d.baseUrl,
      apiKey: s.apiKey || d.apiKey,
      model: s.model || d.model,
    };
  } catch {
    return getDefaultSettings();
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
