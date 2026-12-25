use crate::model::{
    validate_animation_duration_frames, validate_entrance_animation, validate_exit_animation,
    TextAnimationConfig,
};
use mlua::{Function, HookTriggers, Lua, LuaOptions, LuaSerdeExt, StdLib, Table, Value, VmState};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use tauri::Manager;
use uuid::Uuid;

const PLUGINS_MANIFEST_FILE: &str = "plugins.json";
const PLUGINS_DIR_NAME: &str = "plugins";
const PLUGINS_MANIFEST_VERSION: u32 = 1;
const MAX_PLUGIN_BYTES: usize = 128 * 1024;
const LUA_MEMORY_LIMIT_BYTES: usize = 4 * 1024 * 1024;
const LUA_HOOK_EVERY_N_INSTRUCTIONS: u32 = 10_000;
const LUA_MAX_INSTRUCTIONS: u64 = 200_000;
const MAX_PLUGIN_ID_LEN: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LuaPluginManifestEntry {
    id: String,
    enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LuaPluginsManifest {
    version: u32,
    #[serde(default)]
    plugins: Vec<LuaPluginManifestEntry>,
}

impl Default for LuaPluginsManifest {
    fn default() -> Self {
        Self {
            version: PLUGINS_MANIFEST_VERSION,
            plugins: Vec::new(),
        }
    }
}

/// Metadata and source code of a single Lua plugin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LuaPluginInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub events: Vec<String>,
    pub enabled: bool,
    pub code: String,
    pub syntax_error: Option<String>,
}

/// Response returned by `list_lua_plugins`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LuaPluginListResponse {
    pub plugins_dir: String,
    pub plugins: Vec<LuaPluginInfo>,
}

/// Input payload for `save_lua_plugin`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveLuaPluginInput {
    pub id: Option<String>,
    pub code: String,
    pub enabled: Option<bool>,
}

/// Event metadata passed as the first argument to Lua `on_event(event, ctx)`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LuaEventPayload {
    #[serde(rename = "type")]
    pub event_type: String,
    pub track_role: String,
    pub cue_id: String,
    #[serde(default)]
    pub previous_value: serde_json::Value,
    #[serde(default)]
    pub new_value: serde_json::Value,
}

/// Snapshot of a cue exposed to Lua plugins.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LuaCueSnapshot {
    pub id: String,
    pub start_us: u64,
    pub end_us: u64,
    pub text: String,
    #[serde(default)]
    pub animation: Option<TextAnimationConfig>,
}

/// Context passed as the second argument to Lua `on_event(event, ctx)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LuaEventContext {
    pub cue: LuaCueSnapshot,
    #[serde(default)]
    pub previous_cue: Option<LuaCueSnapshot>,
    #[serde(default)]
    pub next_cue: Option<LuaCueSnapshot>,
    pub cue_index: usize,
    pub total_cues: usize,
}

/// Request payload for `run_lua_event`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunLuaEventRequest {
    pub event: LuaEventPayload,
    pub context: LuaEventContext,
}

/// Validated animation patch produced by a Lua plugin.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LuaAnimationPatch {
    pub target: String,
    pub field: String,
    pub value: serde_json::Value,
    pub plugin_id: String,
    pub plugin_name: String,
}

/// Isolated failure reported for a single plugin during `run_lua_event`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LuaPluginError {
    pub plugin_id: String,
    pub plugin_name: String,
    pub message: String,
}

/// Aggregated patches and isolated plugin errors returned by `run_lua_event`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunLuaEventResponse {
    pub patches: Vec<LuaAnimationPatch>,
    pub errors: Vec<LuaPluginError>,
}

struct ParsedPluginHeader {
    name: String,
    description: String,
    events: Vec<String>,
}

/// Checks whether `id` matches `^[a-z0-9][a-z0-9_-]{0,63}$`.
pub fn is_valid_plugin_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_PLUGIN_ID_LEN {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'-')
}

fn validate_plugin_id(id: &str) -> Result<(), String> {
    if is_valid_plugin_id(id) {
        Ok(())
    } else {
        Err(format!(
            "ID de plugin inválido '{id}'. Use apenas letras minúsculas, números, '-' e '_' (1..=64 caracteres, começando por letra ou número)."
        ))
    }
}

fn validate_plugin_size(byte_len: usize) -> Result<(), String> {
    if byte_len > MAX_PLUGIN_BYTES {
        Err(format!(
            "O script Lua excede o limite máximo de {} KB.",
            MAX_PLUGIN_BYTES / 1024
        ))
    } else {
        Ok(())
    }
}

fn validate_lua_extension(path: &Path) -> Result<(), String> {
    let is_lua = path
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("lua"));
    if is_lua {
        Ok(())
    } else {
        Err("O arquivo do plugin precisa usar a extensão .lua.".to_owned())
    }
}

fn plugins_dir(config_dir: &Path) -> PathBuf {
    config_dir.join(PLUGINS_DIR_NAME)
}

fn plugin_file_path(config_dir: &Path, id: &str) -> PathBuf {
    plugins_dir(config_dir).join(format!("{id}.lua"))
}

fn write_bytes_atomically(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Caminho de destino inválido.".to_owned())?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Não foi possível criar a pasta de destino: {error}"))?;

    let temporary = parent.join(format!(".tmp-{}", Uuid::new_v4()));
    let mut file = fs::File::create(&temporary)
        .map_err(|error| format!("Não foi possível criar arquivo temporário: {error}"))?;
    if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
        let _ = fs::remove_file(&temporary);
        return Err(format!("Não foi possível gravar o arquivo: {error}"));
    }
    drop(file);

    if let Err(error) = fs::rename(&temporary, target) {
        let _ = fs::remove_file(&temporary);
        return Err(format!("Não foi possível publicar o arquivo: {error}"));
    }
    Ok(())
}

fn load_manifest(config_dir: &Path) -> Result<LuaPluginsManifest, String> {
    let path = config_dir.join(PLUGINS_MANIFEST_FILE);
    match fs::read(&path) {
        Ok(bytes) => {
            let manifest: LuaPluginsManifest = serde_json::from_slice(&bytes)
                .map_err(|error| format!("Não foi possível interpretar plugins.json: {error}"))?;
            if manifest.version != PLUGINS_MANIFEST_VERSION {
                return Err(format!(
                    "Versão de plugins.json não suportada: {}",
                    manifest.version
                ));
            }
            Ok(manifest)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(LuaPluginsManifest::default())
        }
        Err(error) => Err(format!("Não foi possível ler plugins.json: {error}")),
    }
}

fn save_manifest(config_dir: &Path, manifest: &LuaPluginsManifest) -> Result<(), String> {
    let path = config_dir.join(PLUGINS_MANIFEST_FILE);
    let bytes = serde_json::to_vec_pretty(manifest)
        .map_err(|error| format!("Não foi possível serializar plugins.json: {error}"))?;
    write_bytes_atomically(&path, &bytes)
}

fn parse_header_metadata(id: &str, code: &str) -> ParsedPluginHeader {
    let mut name: Option<String> = None;
    let mut description: Option<String> = None;
    let mut events = Vec::new();
    let mut seen_events = HashSet::new();

    for line in code.lines() {
        let trimmed = line.trim_start();
        if trimmed.is_empty() {
            continue;
        }
        let Some(comment_body) = trimmed.strip_prefix("--") else {
            break;
        };
        let directive = comment_body.trim_start();
        if let Some(value) = parse_header_tag(directive, "@name") {
            if !value.is_empty() && name.is_none() {
                name = Some(value.to_owned());
            }
        } else if let Some(value) = parse_header_tag(directive, "@description") {
            if !value.is_empty() && description.is_none() {
                description = Some(value.to_owned());
            }
        } else if let Some(value) = parse_header_tag(directive, "@on") {
            for event in value.split(',').map(str::trim).filter(|item| !item.is_empty()) {
                if seen_events.insert(event.to_owned()) {
                    events.push(event.to_owned());
                }
            }
        }
    }

    ParsedPluginHeader {
        name: name.unwrap_or_else(|| id.to_owned()),
        description: description.unwrap_or_default(),
        events,
    }
}

fn parse_header_tag<'a>(directive: &'a str, tag: &str) -> Option<&'a str> {
    let rest = directive.strip_prefix(tag)?;
    if rest.is_empty() {
        return Some("");
    }
    if rest.starts_with(char::is_whitespace) {
        Some(rest.trim())
    } else {
        None
    }
}

fn slugify_candidate(raw: &str) -> Option<String> {
    let mut slug = String::new();
    let mut prev_hyphen = false;

    for ch in raw.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_lowercase() || lower.is_ascii_digit() || lower == '_' || lower == '-' {
            if lower == '-' || lower == '_' {
                if !slug.is_empty() && !prev_hyphen {
                    slug.push(lower);
                    prev_hyphen = true;
                }
            } else {
                slug.push(lower);
                prev_hyphen = false;
            }
        } else if !slug.is_empty() && !prev_hyphen {
            slug.push('-');
            prev_hyphen = true;
        }
    }

    let trimmed = slug.trim_matches(['-', '_']);
    if trimmed.is_empty() {
        return None;
    }
    let truncated: String = trimmed.chars().take(52).collect();
    let final_slug = truncated.trim_end_matches(['-', '_']);
    if is_valid_plugin_id(final_slug) {
        Some(final_slug.to_owned())
    } else {
        None
    }
}

fn generate_unique_plugin_id(config_dir: &Path, preferred: Option<&str>) -> String {
    let manifest_ids: HashSet<String> = load_manifest(config_dir)
        .map(|manifest| manifest.plugins.into_iter().map(|p| p.id).collect())
        .unwrap_or_default();

    let base = preferred
        .and_then(slugify_candidate)
        .unwrap_or_else(|| format!("plugin-{}", &Uuid::new_v4().simple().to_string()[..8]));

    let exists = |candidate: &str| {
        manifest_ids.contains(candidate) || plugin_file_path(config_dir, candidate).exists()
    };

    if !exists(&base) {
        return base;
    }

    for suffix in 2..10_000_u32 {
        let suffix_str = format!("-{suffix}");
        let max_base_len = MAX_PLUGIN_ID_LEN.saturating_sub(suffix_str.len());
        let clipped_base: String = base.chars().take(max_base_len).collect();
        let candidate = format!("{clipped_base}{suffix_str}");
        if is_valid_plugin_id(&candidate) && !exists(&candidate) {
            return candidate;
        }
    }

    format!("plugin-{}", &Uuid::new_v4().simple().to_string()[..8])
}

fn create_sandboxed_lua() -> Result<Lua, String> {
    let lua = Lua::new_with(
        StdLib::TABLE | StdLib::STRING | StdLib::MATH | StdLib::UTF8,
        LuaOptions::default(),
    )
    .map_err(|error| format!("Não foi possível inicializar a sandbox Lua: {error}"))?;

    {
        let globals = lua.globals();
        for forbidden in ["dofile", "loadfile", "load", "collectgarbage"] {
            globals.set(forbidden, Value::Nil).map_err(|error| {
                format!("Não foi possível remover global inseguro '{forbidden}': {error}")
            })?;
        }
    }

    lua.set_memory_limit(LUA_MEMORY_LIMIT_BYTES)
        .map_err(|error| format!("Não foi possível configurar o limite de memória Lua: {error}"))?;

    Ok(lua)
}

fn install_instruction_limit_hook(lua: &Lua) -> Arc<AtomicU64> {
    let instruction_counter = Arc::new(AtomicU64::new(0));
    let counter_clone = Arc::clone(&instruction_counter);
    lua.set_hook(
        HookTriggers::new().every_nth_instruction(LUA_HOOK_EVERY_N_INSTRUCTIONS),
        move |_lua, _debug| {
            let total = counter_clone
                .fetch_add(u64::from(LUA_HOOK_EVERY_N_INSTRUCTIONS), Ordering::Relaxed)
                + u64::from(LUA_HOOK_EVERY_N_INSTRUCTIONS);
            if total > LUA_MAX_INSTRUCTIONS {
                Err(mlua::Error::RuntimeError(format!(
                    "Limite de {LUA_MAX_INSTRUCTIONS} instruções Lua excedido (possível loop infinito)."
                )))
            } else {
                Ok(VmState::Continue)
            }
        },
    );
    instruction_counter
}

fn check_lua_syntax(id: &str, code: &str) -> Option<String> {
    let lua = match create_sandboxed_lua() {
        Ok(lua) => lua,
        Err(error) => return Some(error),
    };
    let chunk_name = format!("@{id}.lua");
    match lua.load(code).set_name(&chunk_name).into_function() {
        Ok(_) => None,
        Err(error) => Some(format!("Erro de sintaxe Lua: {error}")),
    }
}

fn build_plugin_info(id: &str, enabled: bool, code: String) -> LuaPluginInfo {
    let header = parse_header_metadata(id, &code);
    let syntax_error = check_lua_syntax(id, &code);
    LuaPluginInfo {
        id: id.to_owned(),
        name: header.name,
        description: header.description,
        events: header.events,
        enabled,
        code,
        syntax_error,
    }
}

fn read_plugin_code(config_dir: &Path, id: &str) -> Result<String, String> {
    let path = plugin_file_path(config_dir, id);
    let metadata = fs::metadata(&path)
        .map_err(|error| format!("Não foi possível localizar o plugin '{id}': {error}"))?;
    validate_plugin_size(usize::try_from(metadata.len()).unwrap_or(usize::MAX))?;
    fs::read_to_string(&path)
        .map_err(|error| format!("Não foi possível ler o plugin '{id}': {error}"))
}

fn collect_plugins(config_dir: &Path) -> Result<Vec<LuaPluginInfo>, String> {
    let manifest = load_manifest(config_dir)?;
    let dir = plugins_dir(config_dir);
    let mut seen_ids = HashSet::new();
    let mut result = Vec::new();

    for entry in &manifest.plugins {
        if !is_valid_plugin_id(&entry.id) {
            continue;
        }
        let path = plugin_file_path(config_dir, &entry.id);
        if !path.is_file() {
            continue;
        }
        if !seen_ids.insert(entry.id.clone()) {
            continue;
        }
        match read_plugin_code(config_dir, &entry.id) {
            Ok(code) => result.push(build_plugin_info(&entry.id, entry.enabled, code)),
            Err(error) => {
                result.push(LuaPluginInfo {
                    id: entry.id.clone(),
                    name: entry.id.clone(),
                    description: String::new(),
                    events: Vec::new(),
                    enabled: entry.enabled,
                    code: String::new(),
                    syntax_error: Some(error),
                });
            }
        }
    }

    if dir.is_dir() {
        let mut untracked = Vec::new();
        let entries = fs::read_dir(&dir)
            .map_err(|error| format!("Não foi possível listar a pasta de plugins: {error}"))?;
        for entry in entries.filter_map(Result::ok) {
            let path = entry.path();
            if !path.is_file() || validate_lua_extension(&path).is_err() {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if is_valid_plugin_id(stem) && !seen_ids.contains(stem) {
                untracked.push(stem.to_owned());
            }
        }
        untracked.sort();
        for id in untracked {
            seen_ids.insert(id.clone());
            match read_plugin_code(config_dir, &id) {
                Ok(code) => result.push(build_plugin_info(&id, false, code)),
                Err(error) => {
                    result.push(LuaPluginInfo {
                        id: id.clone(),
                        name: id,
                        description: String::new(),
                        events: Vec::new(),
                        enabled: false,
                        code: String::new(),
                        syntax_error: Some(error),
                    });
                }
            }
        }
    }

    Ok(result)
}

/// Lists all registered and discovered Lua plugins under `config_dir`.
pub fn list_lua_plugins_in_dir(config_dir: &Path) -> Result<LuaPluginListResponse, String> {
    let dir = plugins_dir(config_dir);
    fs::create_dir_all(&dir)
        .map_err(|error| format!("Não foi possível preparar a pasta de plugins: {error}"))?;
    let plugins = collect_plugins(config_dir)?;
    Ok(LuaPluginListResponse {
        plugins_dir: dir.to_string_lossy().into_owned(),
        plugins,
    })
}

/// Saves or updates a Lua plugin after validating size and sandboxed Lua syntax.
pub fn save_lua_plugin_in_dir(
    config_dir: &Path,
    input: SaveLuaPluginInput,
) -> Result<LuaPluginInfo, String> {
    validate_plugin_size(input.code.len())?;

    let mut manifest = load_manifest(config_dir)?;
    let existing_header = parse_header_metadata("plugin", &input.code);

    let id = match input.id {
        Some(explicit_id) => {
            validate_plugin_id(&explicit_id)?;
            explicit_id
        }
        None => generate_unique_plugin_id(config_dir, Some(&existing_header.name)),
    };

    if let Some(syntax_error) = check_lua_syntax(&id, &input.code) {
        return Err(syntax_error);
    }

    let enabled = if let Some(entry) = manifest.plugins.iter_mut().find(|item| item.id == id) {
        if let Some(explicit_enabled) = input.enabled {
            entry.enabled = explicit_enabled;
        }
        entry.enabled
    } else {
        let initial_enabled = input.enabled.unwrap_or(true);
        manifest.plugins.push(LuaPluginManifestEntry {
            id: id.clone(),
            enabled: initial_enabled,
        });
        initial_enabled
    };

    write_bytes_atomically(&plugin_file_path(config_dir, &id), input.code.as_bytes())?;
    save_manifest(config_dir, &manifest)?;

    Ok(build_plugin_info(&id, enabled, input.code))
}

/// Enables or disables a Lua plugin in `plugins.json`.
pub fn toggle_lua_plugin_in_dir(
    config_dir: &Path,
    id: &str,
    enabled: bool,
) -> Result<LuaPluginInfo, String> {
    validate_plugin_id(id)?;
    let code = read_plugin_code(config_dir, id)?;

    let mut manifest = load_manifest(config_dir)?;
    if let Some(entry) = manifest.plugins.iter_mut().find(|item| item.id == id) {
        entry.enabled = enabled;
    } else {
        manifest.plugins.push(LuaPluginManifestEntry {
            id: id.to_owned(),
            enabled,
        });
    }
    save_manifest(config_dir, &manifest)?;

    Ok(build_plugin_info(id, enabled, code))
}

/// Deletes a Lua plugin script and removes its entry from `plugins.json`.
pub fn delete_lua_plugin_in_dir(config_dir: &Path, id: &str) -> Result<(), String> {
    validate_plugin_id(id)?;

    let mut manifest = load_manifest(config_dir)?;
    let prev_len = manifest.plugins.len();
    manifest.plugins.retain(|item| item.id != id);
    let was_in_manifest = manifest.plugins.len() != prev_len;

    let path = plugin_file_path(config_dir, id);
    let file_existed = path.exists();
    if file_existed {
        fs::remove_file(&path)
            .map_err(|error| format!("Não foi possível excluir o plugin '{id}': {error}"))?;
    }

    if !was_in_manifest && !file_existed {
        return Err(format!("Plugin '{id}' não encontrado."));
    }

    if was_in_manifest {
        save_manifest(config_dir, &manifest)?;
    }
    Ok(())
}

/// Imports an external `.lua` file into `plugins/`, generating a unique ID if needed.
pub fn import_lua_plugin_in_dir(
    config_dir: &Path,
    source_path: &Path,
) -> Result<LuaPluginInfo, String> {
    validate_lua_extension(source_path)?;

    let metadata = fs::metadata(source_path)
        .map_err(|error| format!("Não foi possível acessar o arquivo Lua: {error}"))?;
    if !metadata.is_file() {
        return Err("O caminho informado não é um arquivo válido.".to_owned());
    }
    validate_plugin_size(usize::try_from(metadata.len()).unwrap_or(usize::MAX))?;

    let bytes = fs::read(source_path)
        .map_err(|error| format!("Não foi possível ler o arquivo Lua: {error}"))?;
    validate_plugin_size(bytes.len())?;

    let code = String::from_utf8(bytes)
        .map_err(|_| "O arquivo do plugin precisa estar codificado em UTF-8 válido.".to_owned())?;

    let stem_hint = source_path.file_stem().and_then(|s| s.to_str());
    let initial_header = parse_header_metadata("plugin", &code);
    let preferred = stem_hint
        .filter(|s| !s.trim().is_empty())
        .or(Some(&initial_header.name));
    let id = generate_unique_plugin_id(config_dir, preferred);
    let header = parse_header_metadata(&id, &code);
    let syntax_error = check_lua_syntax(&id, &code);
    let enabled = syntax_error.is_none();

    let mut manifest = load_manifest(config_dir)?;
    manifest.plugins.push(LuaPluginManifestEntry {
        id: id.clone(),
        enabled,
    });

    write_bytes_atomically(&plugin_file_path(config_dir, &id), code.as_bytes())?;
    save_manifest(config_dir, &manifest)?;

    Ok(LuaPluginInfo {
        id,
        name: header.name,
        description: header.description,
        events: header.events,
        enabled,
        code,
        syntax_error,
    })
}

/// Exports a stored Lua plugin to an external `.lua` file.
pub fn export_lua_plugin_in_dir(
    config_dir: &Path,
    id: &str,
    target_path: &Path,
) -> Result<(), String> {
    validate_plugin_id(id)?;
    validate_lua_extension(target_path)?;
    let code = read_plugin_code(config_dir, id)?;
    write_bytes_atomically(target_path, code.as_bytes())
}

/// Runs all enabled plugins subscribed to `request.event.event_type` (or `*`) in order.
pub fn run_lua_event_in_dir(
    config_dir: &Path,
    request: &RunLuaEventRequest,
) -> Result<RunLuaEventResponse, String> {
    let plugins = collect_plugins(config_dir)?;
    let mut patches = Vec::new();
    let mut errors = Vec::new();

    for plugin in plugins {
        if !plugin.enabled {
            continue;
        }
        let subscribed = plugin
            .events
            .iter()
            .any(|ev| ev == "*" || ev == &request.event.event_type);
        if !subscribed {
            continue;
        }

        if let Some(syntax_error) = plugin.syntax_error {
            errors.push(LuaPluginError {
                plugin_id: plugin.id,
                plugin_name: plugin.name,
                message: syntax_error,
            });
            continue;
        }

        match execute_single_plugin(&plugin.id, &plugin.name, &plugin.code, request) {
            Ok((mut plugin_patches, mut patch_errors)) => {
                patches.append(&mut plugin_patches);
                errors.append(&mut patch_errors);
            }
            Err(message) => {
                errors.push(LuaPluginError {
                    plugin_id: plugin.id,
                    plugin_name: plugin.name,
                    message,
                });
            }
        }
    }

    Ok(RunLuaEventResponse { patches, errors })
}

fn execute_single_plugin(
    plugin_id: &str,
    plugin_name: &str,
    code: &str,
    request: &RunLuaEventRequest,
) -> Result<(Vec<LuaAnimationPatch>, Vec<LuaPluginError>), String> {
    let lua = create_sandboxed_lua()?;
    let counter = install_instruction_limit_hook(&lua);
    let chunk_name = format!("@{plugin_id}.lua");

    lua.load(code)
        .set_name(&chunk_name)
        .exec()
        .map_err(|error| format!("Erro ao carregar plugin '{plugin_id}': {error}"))?;

    let globals = lua.globals();
    let on_event: Function = globals.get("on_event").map_err(|_| {
        format!("O plugin '{plugin_id}' não define uma função global 'on_event(event, ctx)' válida.")
    })?;

    counter.store(0, Ordering::Relaxed);
    let serialize_options = mlua::SerializeOptions::new().serialize_none_to_null(false);
    let event_val = lua
        .to_value_with(&request.event, serialize_options)
        .map_err(|error| format!("Falha ao serializar evento para Lua: {error}"))?;
    let ctx_val = lua
        .to_value_with(&request.context, serialize_options)
        .map_err(|error| format!("Falha ao serializar contexto para Lua: {error}"))?;

    let returned: Value = on_event
        .call((event_val, ctx_val))
        .map_err(|error| format!("Erro ao executar on_event: {error}"))?;

    extract_and_validate_patches(&lua, returned, plugin_id, plugin_name, &request.context)
}

fn extract_and_validate_patches(
    lua: &Lua,
    returned: Value,
    plugin_id: &str,
    plugin_name: &str,
    context: &LuaEventContext,
) -> Result<(Vec<LuaAnimationPatch>, Vec<LuaPluginError>), String> {
    match returned {
        Value::Nil => Ok((Vec::new(), Vec::new())),
        Value::Table(table) => {
            let has_single_patch_keys = table_has_key(&table, "field")?
                || table_has_key(&table, "target")?
                || table_has_key(&table, "value")?;

            let mut patches = Vec::new();
            let mut errors = Vec::new();

            if has_single_patch_keys {
                match parse_and_validate_patch(lua, &table, plugin_id, plugin_name, context) {
                    Ok(patch) => patches.push(patch),
                    Err(message) => errors.push(LuaPluginError {
                        plugin_id: plugin_id.to_owned(),
                        plugin_name: plugin_name.to_owned(),
                        message,
                    }),
                }
                return Ok((patches, errors));
            }

            let mut saw_array_item = false;
            for item in table.sequence_values::<Value>() {
                saw_array_item = true;
                let item = item.map_err(|error| format!("Patch retornado inválido: {error}"))?;
                match item {
                    Value::Table(patch_table) => {
                        match parse_and_validate_patch(
                            lua,
                            &patch_table,
                            plugin_id,
                            plugin_name,
                            context,
                        ) {
                            Ok(patch) => patches.push(patch),
                            Err(message) => errors.push(LuaPluginError {
                                plugin_id: plugin_id.to_owned(),
                                plugin_name: plugin_name.to_owned(),
                                message,
                            }),
                        }
                    }
                    _ => errors.push(LuaPluginError {
                        plugin_id: plugin_id.to_owned(),
                        plugin_name: plugin_name.to_owned(),
                        message: "Cada item retornado por on_event deve ser uma tabela de patch."
                            .to_owned(),
                    }),
                }
            }

            if !saw_array_item && !table_is_empty(&table)? {
                return Err(
                    "Valor de retorno de on_event inválido: esperado nil, um patch ou lista de patches."
                        .to_owned(),
                );
            }

            Ok((patches, errors))
        }
        _ => Err(
            "Valor de retorno de on_event inválido: esperado nil, um patch ou lista de patches."
                .to_owned(),
        ),
    }
}

fn table_has_key(table: &Table, key: &str) -> Result<bool, String> {
    let value: Value = table
        .get(key)
        .map_err(|error| format!("Erro ao ler campo '{key}' do retorno Lua: {error}"))?;
    Ok(!matches!(value, Value::Nil))
}

fn table_is_empty(table: &Table) -> Result<bool, String> {
    let mut pairs = table.pairs::<Value, Value>();
    match pairs.next() {
        Some(Ok(_)) => Ok(false),
        Some(Err(error)) => Err(format!("Erro ao inspecionar tabela retornada: {error}")),
        None => Ok(true),
    }
}

fn parse_and_validate_patch(
    lua: &Lua,
    table: &Table,
    plugin_id: &str,
    plugin_name: &str,
    context: &LuaEventContext,
) -> Result<LuaAnimationPatch, String> {
    let target: String = table
        .get("target")
        .map_err(|_| "Patch inválido: campo 'target' ausente ou não é texto.".to_owned())?;
    let field: String = table
        .get("field")
        .map_err(|_| "Patch inválido: campo 'field' ausente ou não é texto.".to_owned())?;
    let raw_value: Value = table
        .get("value")
        .map_err(|error| format!("Patch inválido: falha ao ler 'value': {error}"))?;

    if matches!(raw_value, Value::Nil) {
        return Err("Patch inválido: campo 'value' não pode ser nil.".to_owned());
    }

    validate_patch_target(&target, context)?;
    let json_value: serde_json::Value = lua
        .from_value(raw_value)
        .map_err(|error| format!("Patch inválido: valor incompatível com JSON: {error}"))?;
    let normalized_value = validate_patch_field_and_value(&field, json_value)?;

    Ok(LuaAnimationPatch {
        target,
        field,
        value: normalized_value,
        plugin_id: plugin_id.to_owned(),
        plugin_name: plugin_name.to_owned(),
    })
}

fn validate_patch_target(target: &str, context: &LuaEventContext) -> Result<(), String> {
    if target.trim().is_empty() {
        return Err("Patch inválido: 'target' não pode ser vazio.".to_owned());
    }
    let valid_named_target = matches!(target, "cue" | "previousCue" | "nextCue");
    let valid_cue_id = target == context.cue.id
        || context
            .previous_cue
            .as_ref()
            .is_some_and(|cue| cue.id == target)
        || context
            .next_cue
            .as_ref()
            .is_some_and(|cue| cue.id == target);

    if valid_named_target || valid_cue_id {
        Ok(())
    } else {
        Err(format!("Patch inválido: 'target' desconhecido '{target}'."))
    }
}

fn validate_patch_field_and_value(
    field: &str,
    value: serde_json::Value,
) -> Result<serde_json::Value, String> {
    match field {
        "entrance" => {
            let text = value
                .as_str()
                .ok_or_else(|| "Valor inválido para 'entrance': esperado texto.".to_owned())?;
            validate_entrance_animation(text)?;
            Ok(serde_json::Value::String(text.to_owned()))
        }
        "exit" => {
            let text = value
                .as_str()
                .ok_or_else(|| "Valor inválido para 'exit': esperado texto.".to_owned())?;
            validate_exit_animation(text)?;
            Ok(serde_json::Value::String(text.to_owned()))
        }
        "entranceDurationFrames" | "exitDurationFrames" => {
            let frames = extract_u32_frames(&value).ok_or_else(|| {
                format!("Valor inválido para '{field}': esperado inteiro entre 1 e 120.")
            })?;
            validate_animation_duration_frames(frames)?;
            Ok(serde_json::json!(frames))
        }
        other => Err(format!(
            "Campo de patch não permitido: '{other}'. Permitidos: entrance, exit, entranceDurationFrames, exitDurationFrames."
        )),
    }
}

fn extract_u32_frames(value: &serde_json::Value) -> Option<u32> {
    if let Some(n) = value.as_u64() {
        return u32::try_from(n).ok();
    }
    if let Some(f) = value.as_f64() {
        if f.is_finite() && f >= 0.0 && f.fract() == 0.0 && f <= f64::from(u32::MAX) {
            return Some(f as u32);
        }
    }
    None
}

fn app_config_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|error| format!("Não foi possível resolver a pasta de configurações: {error}"))
}

async fn blocking<T, F>(operation: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .map_err(|error| format!("A operação interna foi interrompida: {error}"))?
}

#[tauri::command]
pub async fn list_lua_plugins(app: tauri::AppHandle) -> Result<LuaPluginListResponse, String> {
    let dir = app_config_dir(&app)?;
    blocking(move || list_lua_plugins_in_dir(&dir)).await
}

#[tauri::command]
pub async fn save_lua_plugin(
    app: tauri::AppHandle,
    input: SaveLuaPluginInput,
) -> Result<LuaPluginInfo, String> {
    let dir = app_config_dir(&app)?;
    blocking(move || save_lua_plugin_in_dir(&dir, input)).await
}

#[tauri::command]
pub async fn toggle_lua_plugin(
    app: tauri::AppHandle,
    id: String,
    enabled: bool,
) -> Result<LuaPluginInfo, String> {
    let dir = app_config_dir(&app)?;
    blocking(move || toggle_lua_plugin_in_dir(&dir, &id, enabled)).await
}

#[tauri::command]
pub async fn delete_lua_plugin(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let dir = app_config_dir(&app)?;
    blocking(move || delete_lua_plugin_in_dir(&dir, &id)).await
}

#[tauri::command]
pub async fn import_lua_plugin(
    app: tauri::AppHandle,
    path: String,
) -> Result<LuaPluginInfo, String> {
    let dir = app_config_dir(&app)?;
    blocking(move || import_lua_plugin_in_dir(&dir, Path::new(&path))).await
}

#[tauri::command]
pub async fn export_lua_plugin(
    app: tauri::AppHandle,
    id: String,
    path: String,
) -> Result<(), String> {
    let dir = app_config_dir(&app)?;
    blocking(move || export_lua_plugin_in_dir(&dir, &id, Path::new(&path))).await
}

#[tauri::command]
pub async fn run_lua_event(
    app: tauri::AppHandle,
    request: RunLuaEventRequest,
) -> Result<RunLuaEventResponse, String> {
    let dir = app_config_dir(&app)?;
    blocking(move || run_lua_event_in_dir(&dir, &request)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!("zyyk-verse-lua-{label}-{}", Uuid::new_v4()))
    }

    fn sample_request(exit_animation: &str) -> RunLuaEventRequest {
        RunLuaEventRequest {
            event: LuaEventPayload {
                event_type: "cue:animation-changed".to_owned(),
                track_role: "translation".to_owned(),
                cue_id: "cue-1".to_owned(),
                previous_value: serde_json::json!("none"),
                new_value: serde_json::json!(exit_animation),
            },
            context: LuaEventContext {
                cue: LuaCueSnapshot {
                    id: "cue-1".to_owned(),
                    start_us: 0,
                    end_us: 1_000_000,
                    text: "Line 1".to_owned(),
                    animation: Some(TextAnimationConfig {
                        entrance: "fade".to_owned(),
                        entrance_duration_frames: 12,
                        entrance_easing: "cubic-out".to_owned(),
                        exit: exit_animation.to_owned(),
                        exit_duration_frames: 12,
                        exit_easing: "cubic-in".to_owned(),
                    }),
                },
                previous_cue: None,
                next_cue: Some(LuaCueSnapshot {
                    id: "cue-2".to_owned(),
                    start_us: 1_000_000,
                    end_us: 2_000_000,
                    text: "Line 2".to_owned(),
                    animation: None,
                }),
                cue_index: 0,
                total_cues: 2,
            },
        }
    }

    #[test]
    fn validates_plugin_ids_and_prevents_path_traversal() {
        assert!(is_valid_plugin_id("mirror-direction"));
        assert!(is_valid_plugin_id("a"));
        assert!(is_valid_plugin_id("plugin_01"));
        assert!(!is_valid_plugin_id(""));
        assert!(!is_valid_plugin_id("-leading-dash"));
        assert!(!is_valid_plugin_id("../escape"));
        assert!(!is_valid_plugin_id("UpperCase"));
        assert!(!is_valid_plugin_id("has space"));
        assert!(!is_valid_plugin_id(&"a".repeat(65)));
    }

    #[test]
    fn crud_import_export_and_header_parsing_work_in_temp_dir() {
        let dir = temp_dir("crud");
        let empty = list_lua_plugins_in_dir(&dir).unwrap();
        assert!(empty.plugins.is_empty());
        assert!(Path::new(&empty.plugins_dir).ends_with("plugins"));

        let code = r#"
-- @name Mirror Flow
-- @description Espelha direção entre blocos
-- @on cue:animation-changed, cue:timing-changed
-- @on studio:preset-applied

function on_event(event, ctx)
  return nil
end
"#
        .trim_start()
        .to_owned();

        let saved = save_lua_plugin_in_dir(
            &dir,
            SaveLuaPluginInput {
                id: None,
                code,
                enabled: None,
            },
        )
        .unwrap();
        assert_eq!(saved.id, "mirror-flow");
        assert_eq!(saved.name, "Mirror Flow");
        assert_eq!(saved.description, "Espelha direção entre blocos");
        assert_eq!(
            saved.events,
            vec![
                "cue:animation-changed",
                "cue:timing-changed",
                "studio:preset-applied"
            ]
        );
        assert!(saved.enabled);
        assert!(saved.syntax_error.is_none());

        let toggled = toggle_lua_plugin_in_dir(&dir, "mirror-flow", false).unwrap();
        assert!(!toggled.enabled);

        let exported_path = dir.join("exported.lua");
        export_lua_plugin_in_dir(&dir, "mirror-flow", &exported_path).unwrap();
        assert!(exported_path.exists());

        let imported = import_lua_plugin_in_dir(&dir, &exported_path).unwrap();
        assert_eq!(imported.id, "exported");

        let imported_collision = import_lua_plugin_in_dir(&dir, &exported_path).unwrap();
        assert_eq!(imported_collision.id, "exported-2");

        let list = list_lua_plugins_in_dir(&dir).unwrap();
        assert_eq!(list.plugins.len(), 3);

        delete_lua_plugin_in_dir(&dir, "exported-2").unwrap();
        let list_after = list_lua_plugins_in_dir(&dir).unwrap();
        assert_eq!(list_after.plugins.len(), 2);

        assert!(export_lua_plugin_in_dir(&dir, "mirror-flow", &dir.join("bad.txt")).is_err());
        assert!(import_lua_plugin_in_dir(&dir, &dir.join("bad.txt")).is_err());

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn executes_directional_mirror_plugin_on_next_cue() {
        let dir = temp_dir("mirror");
        let code = r#"
-- @name Directional Mirror
-- @description Mirrors cue exit direction into nextCue entrance
-- @on cue:animation-changed

local MIRROR = {
  ["to-top"] = "from-bottom",
  ["to-bottom"] = "from-top",
  ["to-left"] = "from-right",
  ["to-right"] = "from-left",
}

function on_event(event, ctx)
  if not ctx.nextCue or not ctx.cue.animation then
    return nil
  end
  local mirrored = MIRROR[ctx.cue.animation.exit]
  if not mirrored then
    return nil
  end
  return {
    {
      target = "nextCue",
      field = "entrance",
      value = mirrored,
    },
    {
      target = "nextCue",
      field = "entranceDurationFrames",
      value = ctx.cue.animation.exitDurationFrames,
    }
  }
end
"#;
        save_lua_plugin_in_dir(
            &dir,
            SaveLuaPluginInput {
                id: Some("directional-mirror".to_owned()),
                code: code.to_owned(),
                enabled: Some(true),
            },
        )
        .unwrap();

        let response = run_lua_event_in_dir(&dir, &sample_request("to-top")).unwrap();
        assert!(response.errors.is_empty());
        assert_eq!(response.patches.len(), 2);
        assert_eq!(response.patches[0].target, "nextCue");
        assert_eq!(response.patches[0].field, "entrance");
        assert_eq!(response.patches[0].value, serde_json::json!("from-bottom"));
        assert_eq!(response.patches[0].plugin_id, "directional-mirror");
        assert_eq!(response.patches[0].plugin_name, "Directional Mirror");
        assert_eq!(response.patches[1].field, "entranceDurationFrames");
        assert_eq!(response.patches[1].value, serde_json::json!(12));

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn sandbox_blocks_os_and_io_access_with_controlled_error() {
        let dir = temp_dir("sandbox-os-io");
        let code = r#"
-- @name Malicious Probe
-- @on *

function on_event(event, ctx)
  os.execute("echo hacked")
  io.open("/etc/passwd", "r")
end
"#;
        save_lua_plugin_in_dir(
            &dir,
            SaveLuaPluginInput {
                id: Some("malicious".to_owned()),
                code: code.to_owned(),
                enabled: Some(true),
            },
        )
        .unwrap();

        let response = run_lua_event_in_dir(&dir, &sample_request("to-top")).unwrap();
        assert!(response.patches.is_empty());
        assert_eq!(response.errors.len(), 1);
        assert_eq!(response.errors[0].plugin_id, "malicious");
        assert!(!response.errors[0].message.is_empty());

        let removed_globals_code = r#"
-- @name Removed Globals Probe
-- @on *

function on_event(event, ctx)
  assert(os == nil and io == nil and package == nil and debug == nil)
  assert(dofile == nil and loadfile == nil and load == nil and collectgarbage == nil)
  return nil
end
"#;
        save_lua_plugin_in_dir(
            &dir,
            SaveLuaPluginInput {
                id: Some("probe-globals".to_owned()),
                code: removed_globals_code.to_owned(),
                enabled: Some(true),
            },
        )
        .unwrap();
        toggle_lua_plugin_in_dir(&dir, "malicious", false).unwrap();
        let probe_response = run_lua_event_in_dir(&dir, &sample_request("to-top")).unwrap();
        assert!(probe_response.errors.is_empty());

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn instruction_limit_aborts_infinite_loop_quickly() {
        let dir = temp_dir("infinite-loop");
        let code = r#"
-- @name Infinite Loop
-- @on *

function on_event(event, ctx)
  while true do
  end
end
"#;
        save_lua_plugin_in_dir(
            &dir,
            SaveLuaPluginInput {
                id: Some("infinite".to_owned()),
                code: code.to_owned(),
                enabled: Some(true),
            },
        )
        .unwrap();

        let started = std::time::Instant::now();
        let response = run_lua_event_in_dir(&dir, &sample_request("to-top")).unwrap();
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
        assert!(response.patches.is_empty());
        assert_eq!(response.errors.len(), 1);
        assert!(response.errors[0].message.contains("instruções"));

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn isolates_syntax_error_without_blocking_other_plugins() {
        let dir = temp_dir("isolated-syntax");

        // Save valid second plugin first, and write a broken first plugin directly on disk
        let broken_code = "-- @name Broken Plugin\n-- @on *\nfunction on_event( return\n";
        let valid_code = r#"
-- @name Valid Plugin
-- @on cue:animation-changed
function on_event(event, ctx)
  return { target = "nextCue", field = "entrance", value = "fade" }
end
"#;
        fs::create_dir_all(plugins_dir(&dir)).unwrap();
        fs::write(plugin_file_path(&dir, "broken"), broken_code).unwrap();
        write_bytes_atomically(&plugin_file_path(&dir, "valid"), valid_code.as_bytes()).unwrap();
        save_manifest(
            &dir,
            &LuaPluginsManifest {
                version: 1,
                plugins: vec![
                    LuaPluginManifestEntry {
                        id: "broken".to_owned(),
                        enabled: true,
                    },
                    LuaPluginManifestEntry {
                        id: "valid".to_owned(),
                        enabled: true,
                    },
                ],
            },
        )
        .unwrap();

        // save_lua_plugin rejects invalid syntax directly
        let save_err = save_lua_plugin_in_dir(
            &dir,
            SaveLuaPluginInput {
                id: Some("broken-save".to_owned()),
                code: broken_code.to_owned(),
                enabled: Some(true),
            },
        )
        .unwrap_err();
        assert!(save_err.contains("sintaxe"));

        // run_lua_event isolates broken plugin error and still runs valid plugin
        let response = run_lua_event_in_dir(&dir, &sample_request("to-top")).unwrap();
        assert_eq!(response.errors.len(), 1);
        assert_eq!(response.errors[0].plugin_id, "broken");
        assert_eq!(response.patches.len(), 1);
        assert_eq!(response.patches[0].plugin_id, "valid");
        assert_eq!(response.patches[0].value, serde_json::json!("fade"));

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_invalid_patch_fields_and_values() {
        let dir = temp_dir("invalid-patch");
        let code = r#"
-- @name Bad Patcher
-- @on *
function on_event(event, ctx)
  return {
    { target = "nextCue", field = "entranceEasing", value = "linear" },
    { target = "nextCue", field = "entranceDurationFrames", value = 999 },
    { target = "nextCue", field = "entrance", value = "fade" }
  }
end
"#;
        save_lua_plugin_in_dir(
            &dir,
            SaveLuaPluginInput {
                id: Some("bad-patcher".to_owned()),
                code: code.to_owned(),
                enabled: Some(true),
            },
        )
        .unwrap();

        let response = run_lua_event_in_dir(&dir, &sample_request("to-top")).unwrap();
        assert_eq!(response.errors.len(), 2);
        assert_eq!(response.patches.len(), 1);
        assert_eq!(response.patches[0].value, serde_json::json!("fade"));

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn imports_lua_with_syntax_error_as_disabled_and_reports_syntax_error() {
        let dir = temp_dir("import-syntax-error");
        fs::create_dir_all(&dir).unwrap();
        let broken_path = dir.join("broken_import.lua");
        let broken_code = "-- @name Broken Import\n-- @on *\nfunction on_event( return\n";
        fs::write(&broken_path, broken_code).unwrap();

        let imported = import_lua_plugin_in_dir(&dir, &broken_path).unwrap();
        assert_eq!(imported.id, "broken_import");
        assert_eq!(imported.name, "Broken Import");
        assert!(!imported.enabled);
        assert!(imported.syntax_error.is_some());

        let listed = list_lua_plugins_in_dir(&dir).unwrap();
        assert_eq!(listed.plugins.len(), 1);
        assert!(!listed.plugins[0].enabled);
        assert!(listed.plugins[0].syntax_error.is_some());

        // Disabled imported plugin does not produce errors on events
        let event_resp = run_lua_event_in_dir(&dir, &sample_request("to-top")).unwrap();
        assert!(event_resp.errors.is_empty());
        assert!(event_resp.patches.is_empty());

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn serializes_option_none_as_falsy_lua_nil() {
        let dir = temp_dir("option-none-nil");
        let code = r#"
-- @name Nil Guard Template
-- @on cue:animation-changed
function on_event(event, ctx)
  if not ctx.nextCue then
    return nil
  end
  if not ctx.cue.animation then
    return nil
  end
  return {
    target = "nextCue",
    field = "entrance",
    value = "fade",
  }
end
"#;
        save_lua_plugin_in_dir(
            &dir,
            SaveLuaPluginInput {
                id: Some("nil-guard".to_owned()),
                code: code.to_owned(),
                enabled: Some(true),
            },
        )
        .unwrap();

        let mut request_no_next = sample_request("to-top");
        request_no_next.context.next_cue = None;
        request_no_next.context.cue.animation = None;

        let resp_no_next = run_lua_event_in_dir(&dir, &request_no_next).unwrap();
        assert!(resp_no_next.errors.is_empty());
        assert!(resp_no_next.patches.is_empty());

        let mut request_with_next_no_anim = sample_request("to-top");
        request_with_next_no_anim.context.cue.animation = None;

        let resp_no_anim = run_lua_event_in_dir(&dir, &request_with_next_no_anim).unwrap();
        assert!(resp_no_anim.errors.is_empty());
        assert!(resp_no_anim.patches.is_empty());

        let _ = fs::remove_dir_all(dir);
    }
}
