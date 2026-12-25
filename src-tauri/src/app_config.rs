use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::Path;
use tauri::Manager;
use uuid::Uuid;

const SETTINGS_FILE_NAME: &str = "settings.json";

/// Persistent application-level settings stored in the Tauri config directory.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub studio_integration_enabled: bool,
}

/// Loads application settings from `dir/settings.json`, returning `Default` when absent.
pub fn load_settings_from_dir(dir: &Path) -> Result<AppSettings, String> {
    let path = dir.join(SETTINGS_FILE_NAME);
    match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("Não foi possível interpretar settings.json: {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(AppSettings::default()),
        Err(error) => Err(format!("Não foi possível ler settings.json: {error}")),
    }
}

/// Persists application settings atomically to `dir/settings.json`.
pub fn save_settings_to_dir(dir: &Path, settings: AppSettings) -> Result<AppSettings, String> {
    fs::create_dir_all(dir)
        .map_err(|error| format!("Não foi possível criar a pasta de configurações: {error}"))?;

    let target = dir.join(SETTINGS_FILE_NAME);
    let temporary = dir.join(format!(".settings-{}.tmp", Uuid::new_v4()));
    let bytes = serde_json::to_vec_pretty(&settings)
        .map_err(|error| format!("Não foi possível serializar as configurações: {error}"))?;

    let mut file = fs::File::create(&temporary).map_err(|error| {
        format!("Não foi possível criar arquivo temporário de configurações: {error}")
    })?;
    if let Err(error) = file.write_all(&bytes).and_then(|_| file.sync_all()) {
        let _ = fs::remove_file(&temporary);
        return Err(format!(
            "Não foi possível gravar as configurações: {error}"
        ));
    }
    drop(file);

    if let Err(error) = fs::rename(&temporary, &target) {
        let _ = fs::remove_file(&temporary);
        return Err(format!(
            "Não foi possível publicar as configurações: {error}"
        ));
    }
    Ok(settings)
}

#[tauri::command]
pub fn load_app_settings(app: tauri::AppHandle) -> Result<AppSettings, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("Não foi possível resolver a pasta de configurações: {error}"))?;
    load_settings_from_dir(&dir)
}

#[tauri::command]
pub fn save_app_settings(
    app: tauri::AppHandle,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("Não foi possível resolver a pasta de configurações: {error}"))?;
    save_settings_to_dir(&dir, settings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_default_settings_when_file_does_not_exist() {
        let root = std::env::temp_dir().join(format!("zyyk-verse-cfg-{}", Uuid::new_v4()));
        let settings = load_settings_from_dir(&root).unwrap();
        assert_eq!(settings, AppSettings {
            studio_integration_enabled: false,
        });
        assert!(!root.exists());
    }

    #[test]
    fn saves_and_loads_app_settings_atomically() {
        let root = std::env::temp_dir().join(format!("zyyk-verse-cfg-{}", Uuid::new_v4()));
        let saved = save_settings_to_dir(
            &root,
            AppSettings {
                studio_integration_enabled: true,
            },
        )
        .unwrap();
        assert!(saved.studio_integration_enabled);

        let raw = fs::read_to_string(root.join(SETTINGS_FILE_NAME)).unwrap();
        assert!(raw.contains("\"studioIntegrationEnabled\": true"));

        let loaded = load_settings_from_dir(&root).unwrap();
        assert_eq!(loaded, saved);

        let leftover_temps = fs::read_dir(&root)
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"));
        assert!(!leftover_temps);

        let disabled = save_settings_to_dir(
            &root,
            AppSettings {
                studio_integration_enabled: false,
            },
        )
        .unwrap();
        assert_eq!(load_settings_from_dir(&root).unwrap(), disabled);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_malformed_settings_json() {
        let root = std::env::temp_dir().join(format!("zyyk-verse-cfg-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join(SETTINGS_FILE_NAME), "{ not valid json").unwrap();

        assert!(load_settings_from_dir(&root).is_err());
        let _ = fs::remove_dir_all(root);
    }
}
