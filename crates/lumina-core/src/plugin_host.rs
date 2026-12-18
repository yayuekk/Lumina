use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::Duration;

use lumina_protocol::{CoreError, PluginBootstrap, PluginDebuggerContribution, PluginManifest};
use serde_json::{Value, json};

use crate::plugin::PluginRegistry;

const PLUGIN_REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

pub struct PluginHostManager {
    registry: PluginRegistry,
    hosts: HashMap<String, Arc<PluginHost>>,
}

pub struct PluginHost {
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
    pending: Mutex<HashMap<u64, mpsc::Sender<Result<Value, CoreError>>>>,
    next_id: AtomicU64,
    closed: Mutex<bool>,
}

impl PluginHostManager {
    pub fn new(roots: Vec<PathBuf>) -> Self {
        Self {
            registry: PluginRegistry::new(roots),
            hosts: HashMap::new(),
        }
    }

    pub fn with_default_roots() -> Self {
        Self {
            registry: PluginRegistry::with_default_roots(),
            hosts: HashMap::new(),
        }
    }

    pub fn with_plugin_dirs(
        bundled: Option<PathBuf>,
        custom: Option<PathBuf>,
        official: Option<PathBuf>,
    ) -> Self {
        Self {
            registry: PluginRegistry::with_plugin_dirs(bundled, custom, official),
            hosts: HashMap::new(),
        }
    }

    pub fn bootstrap(&mut self) -> PluginBootstrap {
        let plugins = self.registry.discover();
        let debuggers = self.registry.list_debuggers();
        PluginBootstrap { plugins, debuggers }
    }

    pub fn registry(&self) -> &PluginRegistry {
        &self.registry
    }

    pub fn debugger_for_source(&self, source_path: &str) -> Option<PluginDebuggerContribution> {
        self.registry.debugger_for_source(source_path)
    }

    pub fn debugger(&self, id: &str) -> Option<PluginDebuggerContribution> {
        self.registry.debugger(id)
    }

    pub fn install_plugin(
        &mut self,
        source: &std::path::Path,
    ) -> Result<PluginBootstrap, CoreError> {
        self.registry.install_from_directory(source)?;
        Ok(self.bootstrap())
    }

    pub fn remove_plugin(&mut self, plugin_id: &str) -> Result<PluginBootstrap, CoreError> {
        if let Some(host) = self.hosts.remove(plugin_id) {
            host.close();
        }
        self.registry.remove_plugin(plugin_id)?;
        Ok(self.bootstrap())
    }

    pub fn activate_debugger(&mut self, debugger_id: &str) -> Result<(), CoreError> {
        self.registry.activate_for_debugger(debugger_id)?;
        let plugin_id = self
            .registry
            .plugin_for_debugger(debugger_id)
            .map(|plugin| plugin.manifest.id.clone())
            .ok_or_else(|| CoreError::new("pluginNotFound", "Debugger plugin not found"))?;
        if self.hosts.contains_key(&plugin_id) {
            return Ok(());
        }
        let entry = self.registry.resolve_main(&plugin_id)?;
        let manifest = self
            .registry
            .plugin_for_debugger(debugger_id)
            .map(|plugin| plugin.manifest.clone())
            .ok_or_else(|| CoreError::new("pluginNotFound", "Debugger plugin not found"))?;
        let host = PluginHost::spawn(&plugin_id, &entry, &manifest)?;
        host.request(
            "initialize",
            json!({
                "protocolVersion": "1",
                "client": { "name": "Lumina", "version": env!("CARGO_PKG_VERSION") }
            }),
        )?;
        host.notify("activated", json!({ "pluginId": plugin_id }))?;
        self.hosts.insert(plugin_id, host);
        Ok(())
    }

    pub fn resolve_debugger(
        &mut self,
        debugger_id: &str,
        source_path: Option<&str>,
        cwd: Option<&str>,
    ) -> Result<Value, CoreError> {
        if !self
            .registry
            .plugin_for_debugger(debugger_id)
            .map(|plugin| plugin.activated)
            .unwrap_or(false)
        {
            self.activate_debugger(debugger_id)?;
        }
        let plugin_id = self
            .registry
            .plugin_for_debugger(debugger_id)
            .map(|plugin| plugin.manifest.id.clone())
            .ok_or_else(|| CoreError::new("pluginNotFound", "Debugger plugin not found"))?;
        let Some(host) = self.hosts.get(&plugin_id) else {
            return Err(CoreError::new(
                "pluginNotActive",
                "Plugin host is not running",
            ));
        };
        host.request(
            "debugger/resolve",
            json!({
                "debuggerId": debugger_id,
                "program": source_path,
                "sourcePath": source_path,
                "cwd": cwd,
            }),
        )
    }
    pub fn emit_debug_event(&mut self, debugger_id: &str, event: Value) -> Result<(), CoreError> {
        let Some(plugin) = self.registry.plugin_for_debugger(debugger_id) else {
            return Ok(());
        };
        let plugin_id = plugin.manifest.id.clone();
        if !self.hosts.contains_key(&plugin_id) {
            self.activate_debugger(debugger_id)?;
        }
        if let Some(host) = self.hosts.get(&plugin_id) {
            let _ = host.notify("debugEvent", event);
        }
        Ok(())
    }
}

impl Drop for PluginHostManager {
    fn drop(&mut self) {
        for (_, host) in self.hosts.drain() {
            host.close();
        }
    }
}

impl PluginHost {
    fn spawn(
        plugin_id: &str,
        entry: &PathBuf,
        manifest: &PluginManifest,
    ) -> Result<Arc<Self>, CoreError> {
        let mut command = plugin_command(entry, manifest)?;
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        crate::hide_console_window(&mut command);
        let mut child = command.spawn().map_err(|error| {
            CoreError::new(
                "pluginSpawn",
                format!("Unable to start plugin {plugin_id}: {error}"),
            )
        })?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| CoreError::new("pluginSpawn", "Plugin stdin is unavailable"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| CoreError::new("pluginSpawn", "Plugin stdout is unavailable"))?;
        let stderr = child.stderr.take();
        let host = Arc::new(Self {
            child: Mutex::new(Some(child)),
            stdin: Mutex::new(Some(stdin)),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            closed: Mutex::new(false),
        });
        let reader = Arc::clone(&host);
        thread::Builder::new()
            .name(format!("lumina-plugin-{plugin_id}"))
            .spawn(move || reader.reader_loop(stdout))
            .map_err(|error| {
                CoreError::new(
                    "pluginThread",
                    format!("Unable to start plugin reader: {error}"),
                )
            })?;
        if let Some(stderr) = stderr {
            thread::spawn(move || {
                let mut reader = BufReader::new(stderr);
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap_or(0) > 0 {
                    line.clear();
                }
            });
        }
        Ok(host)
    }

    fn connected(&self) -> bool {
        !self.closed.lock().map(|c| *c).unwrap_or(true)
            && self.stdin.lock().map(|s| s.is_some()).unwrap_or(false)
    }

    fn write_json(&self, value: &Value) -> Result<(), CoreError> {
        let payload = serde_json::to_string(value).map_err(|error| {
            CoreError::new(
                "pluginEncode",
                format!("Unable to encode plugin message: {error}"),
            )
        })?;
        let mut guard = self
            .stdin
            .lock()
            .map_err(|_| CoreError::new("pluginLock", "Plugin stdin lock poisoned"))?;
        let stdin = guard
            .as_mut()
            .ok_or_else(|| CoreError::new("pluginClosed", "Plugin host is not running"))?;
        writeln!(stdin, "{payload}")
            .and_then(|_| stdin.flush())
            .map_err(|error| {
                CoreError::new(
                    "pluginWrite",
                    format!("Unable to write plugin message: {error}"),
                )
            })
    }

    fn request(&self, method: &str, params: Value) -> Result<Value, CoreError> {
        if !self.connected() {
            return Err(CoreError::new("pluginClosed", "Plugin host is not running"));
        }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending
            .lock()
            .map_err(|_| CoreError::new("pluginLock", "Plugin pending lock poisoned"))?
            .insert(id, tx);
        if let Err(error) = self.write_json(&json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        })) {
            if let Ok(mut pending) = self.pending.lock() {
                pending.remove(&id);
            }
            return Err(error);
        }
        match rx.recv_timeout(PLUGIN_REQUEST_TIMEOUT) {
            Ok(result) => result,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(mut pending) = self.pending.lock() {
                    pending.remove(&id);
                }
                Err(CoreError::new(
                    "pluginTimeout",
                    format!("Plugin request timed out: {method}"),
                ))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(CoreError::new(
                "pluginClosed",
                "Plugin host exited before responding",
            )),
        }
    }

    fn notify(&self, method: &str, params: Value) -> Result<(), CoreError> {
        self.write_json(&json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        }))
    }

    fn reader_loop(self: Arc<Self>, stdout: impl Read) {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let Ok(message) = serde_json::from_str::<Value>(trimmed) else {
                        continue;
                    };
                    self.handle_message(message);
                }
            }
        }
        if let Ok(mut closed) = self.closed.lock() {
            *closed = true;
        }
        if let Ok(mut pending) = self.pending.lock() {
            for (_, sender) in pending.drain() {
                let _ = sender.send(Err(CoreError::new(
                    "pluginClosed",
                    "Plugin host closed its output stream",
                )));
            }
        }
    }

    fn handle_message(&self, message: Value) {
        let Some(id) = message.get("id").and_then(Value::as_u64) else {
            return;
        };
        let sender = self
            .pending
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&id));
        let Some(sender) = sender else { return };
        if let Some(error) = message.get("error") {
            let text = error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Plugin returned an error")
                .to_string();
            let _ = sender.send(Err(CoreError::new("pluginRpcError", text)));
        } else {
            let _ = sender.send(Ok(message.get("result").cloned().unwrap_or(Value::Null)));
        }
    }

    fn close(&self) {
        if let Ok(mut stdin) = self.stdin.lock() {
            *stdin = None;
        }
        if let Ok(mut child) = self.child.lock() {
            if let Some(mut process) = child.take() {
                let _ = process.kill();
                let _ = process.wait();
            }
        }
        if let Ok(mut closed) = self.closed.lock() {
            *closed = true;
        }
    }
}

fn plugin_command(entry: &PathBuf, manifest: &PluginManifest) -> Result<Command, CoreError> {
    let lower = entry.to_string_lossy().to_ascii_lowercase();
    let command = if lower.ends_with(".js") || lower.ends_with(".mjs") || lower.ends_with(".cjs") {
        let mut cmd = Command::new("node");
        cmd.arg(entry);
        cmd
    } else if lower.ends_with(".py") {
        let mut cmd = Command::new("python");
        cmd.arg(entry);
        cmd
    } else {
        Command::new(entry)
    };
    let _ = manifest;
    Ok(command)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn activates_python_plugin_host_and_resolves_debugpy() {
        let plugins_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("plugins");
        let mut manager = PluginHostManager::new(vec![plugins_dir]);
        let bootstrap = manager.bootstrap();
        assert!(
            bootstrap
                .plugins
                .iter()
                .any(|plugin| plugin.id == "lumina.debug-python"),
            "bootstrap={bootstrap:?}"
        );
        manager.activate_debugger("python").unwrap();
        let resolved = manager
            .resolve_debugger("python", Some("main.py"), Some("."))
            .unwrap();
        assert_eq!(resolved["adapter"], "debugpy");
        assert_eq!(resolved["transport"], "stdio");
        assert!(resolved["command"].as_str().is_some());
        assert!(manager.registry().debugger_for_source("main.py").is_some());
    }
}
