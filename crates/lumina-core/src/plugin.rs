use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use lumina_protocol::{CoreError, PluginDebuggerContribution, PluginManifest, PluginSummary};
use serde_json::Value;

pub type PluginLogSink = Arc<dyn Fn(String) + Send + Sync + 'static>;

#[derive(Debug, Clone)]
struct PluginRoot {
    path: PathBuf,
    category: String,
}

pub struct PluginRegistry {
    roots: Vec<PluginRoot>,
    plugins: HashMap<String, LoadedPlugin>,
    sink: Option<PluginLogSink>,
}

pub struct LoadedPlugin {
    pub manifest: PluginManifest,
    pub root: PathBuf,
    pub category: String,
    pub activated: bool,
    pub last_error: Option<String>,
}

impl PluginRegistry {
    pub fn new(roots: Vec<PathBuf>) -> Self {
        Self {
            roots: roots
                .into_iter()
                .map(|path| PluginRoot {
                    path,
                    category: "default".to_string(),
                })
                .collect(),
            plugins: HashMap::new(),
            sink: None,
        }
    }

    pub fn with_plugin_dirs(
        bundled: Option<PathBuf>,
        custom: Option<PathBuf>,
        official: Option<PathBuf>,
    ) -> Self {
        let mut roots = Vec::new();
        if let Some(custom) = custom {
            roots.push(PluginRoot {
                path: custom,
                category: "custom".to_string(),
            });
        }
        if let Some(official) = official {
            roots.push(PluginRoot {
                path: official,
                category: "official".to_string(),
            });
        }
        if let Some(bundled) = bundled {
            roots.push(PluginRoot {
                path: bundled,
                category: "default".to_string(),
            });
        }
        if let Ok(cwd) = std::env::current_dir() {
            roots.push(PluginRoot {
                path: cwd.join("plugins"),
                category: "default".to_string(),
            });
        }
        if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
            roots.push(PluginRoot {
                path: PathBuf::from(manifest_dir)
                    .join("..")
                    .join("..")
                    .join("plugins"),
                category: "default".to_string(),
            });
        }
        let mut seen = HashSet::new();
        roots.retain(|root| seen.insert(root.path.clone()));
        Self {
            roots,
            plugins: HashMap::new(),
            sink: None,
        }
    }

    pub fn with_default_roots() -> Self {
        let mut roots: Vec<PluginRoot> = Vec::new();
        if let Ok(explicit) = std::env::var("LUMINA_CUSTOM_PLUGIN_DIR") {
            if !explicit.trim().is_empty() {
                roots.push(PluginRoot {
                    path: PathBuf::from(explicit),
                    category: "custom".to_string(),
                });
            }
        }
        if let Ok(explicit) = std::env::var("LUMINA_PLUGIN_DIR") {
            if !explicit.trim().is_empty() {
                roots.push(PluginRoot {
                    path: PathBuf::from(explicit),
                    category: "custom".to_string(),
                });
            }
        }
        if let Ok(explicit) = std::env::var("LUMINA_OFFICIAL_PLUGIN_DIR") {
            if !explicit.trim().is_empty() {
                roots.push(PluginRoot {
                    path: PathBuf::from(explicit),
                    category: "official".to_string(),
                });
            }
        }
        if let Ok(explicit) = std::env::var("LUMINA_BUNDLED_PLUGIN_DIR") {
            if !explicit.trim().is_empty() {
                roots.push(PluginRoot {
                    path: PathBuf::from(explicit),
                    category: "default".to_string(),
                });
            }
        }
        if let Ok(cwd) = std::env::current_dir() {
            roots.push(PluginRoot {
                path: cwd.join("plugins"),
                category: "default".to_string(),
            });
        }
        if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
            roots.push(PluginRoot {
                path: PathBuf::from(manifest_dir)
                    .join("..")
                    .join("..")
                    .join("plugins"),
                category: "default".to_string(),
            });
        }
        let mut seen = HashSet::new();
        roots.retain(|root| seen.insert(root.path.clone()));
        Self {
            roots,
            plugins: HashMap::new(),
            sink: None,
        }
    }

    pub fn set_sink(&mut self, sink: PluginLogSink) {
        self.sink = Some(sink);
    }

    pub fn custom_root(&self) -> Option<&Path> {
        self.roots
            .iter()
            .find(|root| root.category == "custom")
            .map(|root| root.path.as_path())
    }

    pub fn install_from_directory(&mut self, source: &Path) -> Result<PluginSummary, CoreError> {
        let source = fs::canonicalize(source).map_err(|error| {
            CoreError::new(
                "pluginInstallSource",
                format!("Unable to open plugin folder: {error}"),
            )
        })?;
        if !source.is_dir() {
            return Err(CoreError::new(
                "pluginInstallSource",
                "Plugin source must be a folder",
            ));
        }
        let manifest = load_manifest(&source.join("plugin.json"), &source)?;
        let custom_root = self
            .custom_root()
            .ok_or_else(|| {
                CoreError::new(
                    "pluginInstallRoot",
                    "Custom plugin folder is not configured",
                )
            })?
            .to_path_buf();
        fs::create_dir_all(&custom_root).map_err(|error| {
            CoreError::new(
                "pluginInstallRoot",
                format!("Unable to create custom plugin folder: {error}"),
            )
        })?;
        let custom_root = fs::canonicalize(&custom_root).map_err(|error| {
            CoreError::new(
                "pluginInstallRoot",
                format!("Unable to resolve custom plugin folder: {error}"),
            )
        })?;
        let target = custom_root.join(&manifest.id);
        if target == source {
            self.discover();
            return self
                .summaries()
                .into_iter()
                .find(|plugin| plugin.id == manifest.id)
                .ok_or_else(|| {
                    CoreError::new("pluginInstallFailed", "Installed plugin was not discovered")
                });
        }

        let staging = custom_root.join(format!(".installing-{}", manifest.id));
        if staging.exists() {
            let _ = fs::remove_dir_all(&staging);
        }
        if let Err(error) = copy_plugin_directory(&source, &staging) {
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
        if target.exists() {
            fs::remove_dir_all(&target).map_err(|error| {
                let _ = fs::remove_dir_all(&staging);
                CoreError::new(
                    "pluginInstallReplace",
                    format!("Unable to replace existing plugin: {error}"),
                )
            })?;
        }
        fs::rename(&staging, &target).map_err(|error| {
            let _ = fs::remove_dir_all(&staging);
            CoreError::new(
                "pluginInstallMove",
                format!("Unable to place plugin in custom plugin folder: {error}"),
            )
        })?;
        self.discover();
        self.summaries()
            .into_iter()
            .find(|plugin| plugin.id == manifest.id)
            .ok_or_else(|| {
                CoreError::new(
                    "pluginInstallFailed",
                    "Installed plugin was not discovered after copying",
                )
            })
    }

    pub fn remove_plugin(&mut self, plugin_id: &str) -> Result<(), CoreError> {
        let plugin = self.plugins.get(plugin_id).ok_or_else(|| {
            CoreError::new("pluginNotFound", format!("Unknown plugin {plugin_id}"))
        })?;
        if plugin.category != "custom" {
            return Err(CoreError::new(
                "pluginRemoveDenied",
                "Bundled and official plugins cannot be removed from the custom plugin folder",
            ));
        }
        let custom_root = self
            .custom_root()
            .ok_or_else(|| {
                CoreError::new(
                    "pluginRemoveDenied",
                    "Custom plugin folder is not configured",
                )
            })?
            .to_path_buf();
        let custom_root = fs::canonicalize(&custom_root).map_err(|error| {
            CoreError::new(
                "pluginRemoveDenied",
                format!("Unable to resolve custom plugin folder: {error}"),
            )
        })?;
        let plugin_root = fs::canonicalize(&plugin.root).map_err(|error| {
            CoreError::new(
                "pluginRemoveDenied",
                format!("Unable to resolve plugin folder: {error}"),
            )
        })?;
        if plugin_root == custom_root || !plugin_root.starts_with(&custom_root) {
            return Err(CoreError::new(
                "pluginRemoveDenied",
                "Plugin folder is outside the custom plugin directory",
            ));
        }
        fs::remove_dir_all(&plugin_root).map_err(|error| {
            CoreError::new(
                "pluginRemoveFailed",
                format!("Unable to remove plugin: {error}"),
            )
        })?;
        self.discover();
        Ok(())
    }

    fn log(&self, message: String) {
        if let Some(sink) = &self.sink {
            sink(message);
        }
    }

    pub fn discover(&mut self) -> Vec<PluginSummary> {
        self.plugins.clear();
        let mut seen_roots = HashSet::new();
        for root in &self.roots {
            let root_path = &root.path;
            if !root_path.is_dir() {
                continue;
            }
            if !seen_roots.insert(root_path.clone()) {
                continue;
            }
            let entries = match fs::read_dir(root_path) {
                Ok(entries) => entries,
                Err(error) => {
                    self.log(format!(
                        "plugin root unreadable ({}): {error}",
                        root_path.display()
                    ));
                    continue;
                }
            };
            for entry in entries.flatten() {
                let dir = entry.path();
                if !dir.is_dir() {
                    continue;
                }
                let manifest_path = dir.join("plugin.json");
                if !manifest_path.is_file() {
                    continue;
                }
                match load_manifest(&manifest_path, &dir) {
                    Ok(manifest) => {
                        let id = manifest.id.clone();
                        if self.plugins.contains_key(&id) {
                            self.log(format!("duplicate plugin id ignored: {id}"));
                            continue;
                        }
                        self.plugins.insert(
                            id,
                            LoadedPlugin {
                                manifest,
                                root: dir,
                                category: root.category.clone(),
                                activated: false,
                                last_error: None,
                            },
                        );
                    }
                    Err(error) => {
                        self.log(format!(
                            "plugin manifest rejected ({}): [{}] {}",
                            manifest_path.display(),
                            error.code,
                            error.message
                        ));
                    }
                }
            }
        }
        self.summaries()
    }

    pub fn summaries(&self) -> Vec<PluginSummary> {
        let mut items: Vec<PluginSummary> = self
            .plugins
            .values()
            .map(|plugin| PluginSummary {
                id: plugin.manifest.id.clone(),
                name: plugin.manifest.name.clone(),
                version: plugin.manifest.version.clone(),
                description: plugin.manifest.description.clone(),
                runtime: plugin.manifest.runtime.clone(),
                activated: plugin.activated,
                debugger_count: plugin.manifest.contributes.debuggers.len() as u32,
                permissions: plugin.manifest.permissions.clone(),
                error: plugin.last_error.clone(),
                category: plugin.category.clone(),
                install_path: Some(plugin.root.to_string_lossy().into_owned()),
            })
            .collect();
        items.sort_by(|a, b| a.id.cmp(&b.id));
        items
    }

    pub fn list_debuggers(&self) -> Vec<PluginDebuggerContribution> {
        self.plugins
            .values()
            .flat_map(|plugin| plugin.manifest.contributes.debuggers.iter().cloned())
            .collect()
    }

    pub fn debugger(&self, id: &str) -> Option<PluginDebuggerContribution> {
        self.plugins
            .values()
            .flat_map(|plugin| plugin.manifest.contributes.debuggers.iter())
            .find(|debugger| debugger.id == id)
            .cloned()
    }

    pub fn debugger_for_source(&self, source_path: &str) -> Option<PluginDebuggerContribution> {
        let lower = source_path.to_ascii_lowercase();
        self.list_debuggers().into_iter().find(|debugger| {
            debugger
                .languages
                .iter()
                .any(|language| language_matches(&lower, language))
                || debugger.extensions.iter().any(|extension| {
                    let ext = extension.trim_start_matches('.').to_ascii_lowercase();
                    !ext.is_empty() && lower.ends_with(&format!(".{ext}"))
                })
        })
    }

    pub fn plugin_for_debugger(&self, debugger_id: &str) -> Option<&LoadedPlugin> {
        self.plugins.values().find(|plugin| {
            plugin
                .manifest
                .contributes
                .debuggers
                .iter()
                .any(|debugger| debugger.id == debugger_id)
        })
    }

    pub fn check_permission(&self, debugger_id: &str, permission: &str) -> Result<(), CoreError> {
        let Some(plugin) = self.plugin_for_debugger(debugger_id) else {
            return Err(CoreError::new(
                "pluginNotFound",
                format!("No plugin provides debugger {debugger_id}"),
            ));
        };
        if plugin
            .manifest
            .permissions
            .iter()
            .any(|item| item == permission)
        {
            return Ok(());
        }
        Err(CoreError::new(
            "pluginPermissionDenied",
            format!(
                "Plugin {} does not declare permission {permission}",
                plugin.manifest.id
            ),
        ))
    }

    pub fn resolve_main(&self, plugin_id: &str) -> Result<PathBuf, CoreError> {
        let plugin = self.plugins.get(plugin_id).ok_or_else(|| {
            CoreError::new("pluginNotFound", format!("Unknown plugin {plugin_id}"))
        })?;
        let main = PathBuf::from(&plugin.manifest.main);
        let path = if main.is_absolute() {
            main
        } else {
            plugin.root.join(main)
        };
        if !path.exists() {
            return Err(CoreError::new(
                "pluginEntryMissing",
                format!("Plugin entry does not exist: {}", path.display()),
            ));
        }
        Ok(path)
    }

    pub fn mark_activated(&mut self, plugin_id: &str, error: Option<String>) {
        if let Some(plugin) = self.plugins.get_mut(plugin_id) {
            plugin.activated = error.is_none();
            plugin.last_error = error;
        }
    }

    pub fn activate_for_debugger(&mut self, debugger_id: &str) -> Result<(), CoreError> {
        self.check_permission(debugger_id, "debugger")?;
        let plugin_id = self
            .plugin_for_debugger(debugger_id)
            .map(|plugin| plugin.manifest.id.clone())
            .ok_or_else(|| CoreError::new("pluginNotFound", "Debugger plugin not found"))?;
        if self
            .plugins
            .get(&plugin_id)
            .map(|plugin| plugin.activated)
            .unwrap_or(false)
        {
            return Ok(());
        }
        let _ = self.resolve_main(&plugin_id)?;
        let plugin = self.plugins.get_mut(&plugin_id).expect("plugin exists");
        if !plugin
            .manifest
            .permissions
            .iter()
            .any(|item| item == "debugger")
        {
            return Err(CoreError::new(
                "pluginPermissionDenied",
                "Debugger plugin must declare the debugger permission",
            ));
        }
        plugin.activated = true;
        plugin.last_error = None;
        Ok(())
    }
}

fn language_matches(lower_path: &str, language: &str) -> bool {
    let language = language.to_ascii_lowercase();
    match language.as_str() {
        "python" => {
            lower_path.ends_with(".py")
                || lower_path.ends_with(".pyw")
                || lower_path.ends_with(".pyi")
        }
        "rust" => lower_path.ends_with(".rs"),
        "javascript" => {
            lower_path.ends_with(".js")
                || lower_path.ends_with(".jsx")
                || lower_path.ends_with(".mjs")
                || lower_path.ends_with(".cjs")
        }
        "typescript" => {
            lower_path.ends_with(".ts")
                || lower_path.ends_with(".tsx")
                || lower_path.ends_with(".mts")
                || lower_path.ends_with(".cts")
        }
        _ => lower_path.ends_with(&format!(".{language}")),
    }
}

fn load_manifest(path: &Path, root: &Path) -> Result<PluginManifest, CoreError> {
    let raw = fs::read_to_string(path).map_err(|error| {
        CoreError::new(
            "pluginManifestRead",
            format!("Unable to read plugin manifest {}: {error}", path.display()),
        )
    })?;
    let manifest: PluginManifest = serde_json::from_str(&raw).map_err(|error| {
        CoreError::new(
            "pluginManifestParse",
            format!("Invalid plugin manifest {}: {error}", path.display()),
        )
    })?;
    validate_manifest(&manifest, root)?;
    Ok(manifest)
}

pub fn validate_manifest(manifest: &PluginManifest, root: &Path) -> Result<(), CoreError> {
    if manifest.id.trim().is_empty()
        || manifest.id.contains("..")
        || manifest.id.starts_with('.')
        || manifest.id.ends_with('.')
        || !manifest
            .id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_'))
    {
        return Err(CoreError::new(
            "pluginManifestInvalid",
            "Plugin id must contain only letters, digits, '.', '-' or '_'",
        ));
    }
    if manifest.name.trim().is_empty() {
        return Err(CoreError::new(
            "pluginManifestInvalid",
            "Plugin name is required",
        ));
    }
    let required = manifest.engines.lumina.as_str();
    if !version_satisfies(&manifest.protocol_version, "1") || !engine_satisfies(required) {
        return Err(CoreError::new(
            "pluginIncompatible",
            format!(
                "Plugin {} targets protocol {} / Lumina {} but host supports protocol 1 / >=0.1.0",
                manifest.id, manifest.protocol_version, required
            ),
        ));
    }
    if manifest.main.trim().is_empty() {
        return Err(CoreError::new(
            "pluginManifestInvalid",
            "Plugin main entry is required",
        ));
    }
    let main_path = if Path::new(&manifest.main).is_absolute() {
        PathBuf::from(&manifest.main)
    } else {
        root.join(&manifest.main)
    };
    if !main_path.exists() {
        return Err(CoreError::new(
            "pluginEntryMissing",
            format!("Plugin entry {} was not found", main_path.display()),
        ));
    }
    let mut ids = HashSet::new();
    for debugger in &manifest.contributes.debuggers {
        if debugger.id.trim().is_empty() || debugger.name.trim().is_empty() {
            return Err(CoreError::new(
                "pluginManifestInvalid",
                "Debugger contributions require id and name",
            ));
        }
        if !ids.insert(debugger.id.clone()) {
            return Err(CoreError::new(
                "pluginManifestInvalid",
                format!("Duplicate debugger id {}", debugger.id),
            ));
        }
        if debugger.adapter.trim().is_empty() {
            return Err(CoreError::new(
                "pluginManifestInvalid",
                format!("Debugger {} requires an adapter", debugger.id),
            ));
        }
    }
    Ok(())
}

fn copy_plugin_directory(source: &Path, target: &Path) -> Result<(), CoreError> {
    fs::create_dir_all(target).map_err(|error| {
        CoreError::new(
            "pluginInstallCopy",
            format!("Unable to create plugin directory: {error}"),
        )
    })?;
    for entry in fs::read_dir(source).map_err(|error| {
        CoreError::new(
            "pluginInstallCopy",
            format!("Unable to read plugin folder: {error}"),
        )
    })? {
        let entry = entry.map_err(|error| {
            CoreError::new(
                "pluginInstallCopy",
                format!("Unable to read plugin entry: {error}"),
            )
        })?;
        let file_type = entry.file_type().map_err(|error| {
            CoreError::new(
                "pluginInstallCopy",
                format!("Unable to inspect plugin entry: {error}"),
            )
        })?;
        if file_type.is_symlink() {
            continue;
        }
        let source_path = entry.path();
        let target_path = target.join(entry.file_name());
        if file_type.is_dir() {
            copy_plugin_directory(&source_path, &target_path)?;
        } else if file_type.is_file() {
            fs::copy(&source_path, &target_path).map_err(|error| {
                CoreError::new(
                    "pluginInstallCopy",
                    format!("Unable to copy {}: {error}", source_path.display()),
                )
            })?;
        }
    }
    Ok(())
}

fn engine_satisfies(requirement: &str) -> bool {
    let requirement = requirement.trim();
    if requirement.is_empty() {
        return true;
    }
    let version = env!("CARGO_PKG_VERSION");
    parse_semver(version)
        .zip(parse_semver(
            &requirement.trim_start_matches(['>', '=', '^', '~', ' ']),
        ))
        .map(|(host, required)| host >= required)
        .unwrap_or(true)
}

fn version_satisfies(actual: &str, required_major: &str) -> bool {
    actual
        .split('.')
        .next()
        .map(|major| major == required_major)
        .unwrap_or(true)
}

fn parse_semver(value: &str) -> Option<(u64, u64, u64)> {
    let mut parts = value.trim().split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().unwrap_or("0").parse().ok()?;
    let patch = parts.next().unwrap_or("0").parse().ok()?;
    Some((major, minor, patch))
}

pub fn manifest_to_value(manifest: &PluginManifest) -> Value {
    serde_json::to_value(manifest).unwrap_or(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn fixture_root(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("lumina-plugin-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("bin").join("host.mjs"), "// fixture").unwrap();
        let plugin_root = root.join("lumina.test-debugger");
        fs::create_dir_all(plugin_root.join("bin")).unwrap();
        fs::write(plugin_root.join("bin").join("host.mjs"), "// fixture").unwrap();
        fs::write(
            plugin_root.join("plugin.json"),
            r#"{
              "id": "lumina.test-debugger",
              "name": "Test Debugger",
              "version": "0.1.0",
              "protocolVersion": "1",
              "description": "test fixture",
              "runtime": "node-bridge",
              "main": "./bin/host.mjs",
              "activationEvents": ["onDebug:test"],
              "permissions": ["debugger"],
              "engines": { "lumina": ">=0.1.0" },
              "contributes": {
                "commands": [],
                "languages": ["python"],
                "projectDetectors": [],
                "debuggers": [{
                  "id": "test",
                  "name": "Test Debugger",
                  "adapter": "mock",
                  "languages": ["python"],
                  "extensions": [".py"],
                  "supportsLaunch": true,
                  "supportsAttach": false,
                  "defaultRequest": "launch",
                  "defaultStopOnEntry": true,
                  "programTemplate": "${file}",
                  "adapterCommand": [],
                  "adapterEnv": []
                }]
              }
            }"#,
        )
        .unwrap();
        root
    }

    #[test]
    fn discovers_and_validates_debugger_contributions() {
        let root = fixture_root("discover");
        let mut registry = PluginRegistry::new(vec![root.clone()]);
        let plugins = registry.discover();
        assert_eq!(plugins.len(), 1, "plugins={plugins:?}");
        assert_eq!(plugins[0].debugger_count, 1);
        let debugger = registry
            .debugger_for_source("app.py")
            .expect("python debugger");
        assert_eq!(debugger.id, "test");
        registry.check_permission("test", "debugger").unwrap();
        assert!(registry.check_permission("test", "network").is_err());
        registry.activate_for_debugger("test").unwrap();
        assert!(
            registry
                .plugins
                .get("lumina.test-debugger")
                .unwrap()
                .activated
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_manifest_without_debugger_permission() {
        let root = fixture_root("permission");
        let manifest_path = root.join("lumina.test-debugger").join("plugin.json");
        let raw = fs::read_to_string(&manifest_path).unwrap();
        fs::write(
            &manifest_path,
            raw.replace("\"permissions\": [\"debugger\"]", "\"permissions\": []"),
        )
        .unwrap();
        let manifest: PluginManifest =
            serde_json::from_str(&fs::read_to_string(&manifest_path).unwrap()).unwrap();
        assert!(validate_manifest(&manifest, &root).is_ok());
        let mut registry = PluginRegistry::new(vec![root.clone()]);
        registry.discover();
        let error = registry.activate_for_debugger("test").unwrap_err();
        assert_eq!(error.code, "pluginPermissionDenied");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn discovers_first_party_python_debugger_plugin() {
        let plugins_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("plugins");
        let mut registry = PluginRegistry::new(vec![plugins_dir]);
        let plugins = registry.discover();
        assert!(
            plugins
                .iter()
                .any(|plugin| plugin.id == "lumina.debug-python"),
            "plugins={plugins:?}"
        );
        let debugger = registry
            .debugger_for_source("main.py")
            .expect("python debugger contribution");
        assert_eq!(debugger.adapter, "debugpy");
        assert!(debugger.supports_launch);
    }

    #[test]
    fn installs_and_removes_custom_plugins_in_the_custom_root() {
        let source_parent = fixture_root("install");
        let source = source_parent.join("lumina.test-debugger");
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or_default();
        let custom_root = std::env::temp_dir().join(format!(
            "lumina-plugin-custom-{}-{unique}",
            std::process::id()
        ));
        let mut registry = PluginRegistry::with_plugin_dirs(None, Some(custom_root.clone()), None);
        let installed = registry
            .install_from_directory(&source)
            .expect("install custom plugin");
        assert_eq!(installed.category, "custom");
        assert!(
            installed
                .install_path
                .as_deref()
                .unwrap_or_default()
                .contains("lumina.test-debugger")
        );
        assert!(
            custom_root
                .join("lumina.test-debugger/plugin.json")
                .is_file()
        );
        registry
            .remove_plugin("lumina.test-debugger")
            .expect("remove custom plugin");
        assert!(!custom_root.join("lumina.test-debugger").exists());
        let _ = fs::remove_dir_all(source_parent);
        let _ = fs::remove_dir_all(custom_root);
    }
}
