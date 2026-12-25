import {
  createDefaultAppSettings,
  normalizeAppSettings,
  type AppSettings,
} from '../domain/pluginPatches.ts';

const APP_SETTINGS_STORAGE_KEY = 'zyykVerse.appSettings';

function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function loadAppSettings(): Promise<AppSettings> {
  if (!inTauri()) {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(APP_SETTINGS_STORAGE_KEY) : null;
      return raw ? normalizeAppSettings(JSON.parse(raw) as Partial<AppSettings>) : createDefaultAppSettings();
    } catch {
      return createDefaultAppSettings();
    }
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const loaded = await invoke<Partial<AppSettings>>('load_app_settings');
  return normalizeAppSettings(loaded);
}

export async function saveAppSettings(settings: AppSettings): Promise<AppSettings> {
  const normalized = normalizeAppSettings(settings);
  if (!inTauri()) {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    }
    return normalized;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const saved = await invoke<Partial<AppSettings>>('save_app_settings', { settings: normalized });
  return normalizeAppSettings(saved);
}
