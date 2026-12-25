import type {
  LuaPluginInfo,
  LuaPluginListResponse,
  RunLuaEventRequest,
  RunLuaEventResponse,
  SaveLuaPluginInput,
} from '../domain/pluginPatches.ts';

function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function listLuaPlugins(): Promise<LuaPluginListResponse> {
  if (!inTauri()) return { pluginsDir: '', plugins: [] };
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<LuaPluginListResponse>('list_lua_plugins');
}

export async function saveLuaPlugin(input: SaveLuaPluginInput): Promise<LuaPluginInfo> {
  if (!inTauri()) throw new Error('Plugins Lua requerem o aplicativo desktop.');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<LuaPluginInfo>('save_lua_plugin', { input });
}

export async function toggleLuaPlugin(id: string, enabled: boolean): Promise<LuaPluginInfo> {
  if (!inTauri()) throw new Error('Plugins Lua requerem o aplicativo desktop.');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<LuaPluginInfo>('toggle_lua_plugin', { id, enabled });
}

export async function deleteLuaPlugin(id: string): Promise<void> {
  if (!inTauri()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('delete_lua_plugin', { id });
}

export async function importLuaPlugin(path: string): Promise<LuaPluginInfo> {
  if (!inTauri()) throw new Error('Plugins Lua requerem o aplicativo desktop.');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<LuaPluginInfo>('import_lua_plugin', { path });
}

export async function exportLuaPlugin(id: string, path: string): Promise<void> {
  if (!inTauri()) throw new Error('Plugins Lua requerem o aplicativo desktop.');
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('export_lua_plugin', { id, path });
}

export async function runLuaEvent(request: RunLuaEventRequest): Promise<RunLuaEventResponse> {
  if (!inTauri()) return { patches: [], errors: [] };
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<RunLuaEventResponse>('run_lua_event', { request });
}

export async function chooseLuaImportPath(labels: {
  title?: string;
  filterName?: string;
} = {}): Promise<string | null> {
  if (!inTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const path = await open({
    multiple: false,
    title: labels.title ?? 'Importar plugin Lua',
    filters: [{ name: labels.filterName ?? 'Lua Script', extensions: ['lua'] }],
  });
  return typeof path === 'string' ? path : null;
}

export async function chooseLuaExportPath(
  suggestedName: string,
  labels: { title?: string; filterName?: string } = {},
): Promise<string | null> {
  if (!inTauri()) return suggestedName.endsWith('.lua') ? suggestedName : `${suggestedName}.lua`;
  const { save } = await import('@tauri-apps/plugin-dialog');
  return save({
    defaultPath: suggestedName.endsWith('.lua') ? suggestedName : `${suggestedName}.lua`,
    title: labels.title ?? 'Exportar plugin Lua',
    filters: [{ name: labels.filterName ?? 'Lua Script', extensions: ['lua'] }],
  });
}
