use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::Duration;

use lumina_protocol::{
    CoreError, DebugBootstrap, DebugBreakpoint, DebugConfiguration, DebugEvent, DebugOutputEntry,
    DebugScope, DebugSessionSnapshot, DebugSource, DebugStackFrame, DebugThread, DebugVariable,
};
use serde_json::{Value, json};

pub type DebugEventSink = Arc<dyn Fn(DebugEvent) + Send + Sync + 'static>;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_OUTPUT: usize = 240_000;
const MAX_VARIABLES: usize = 500;

pub struct DebugManager {
    adapter: Option<Arc<DebugAdapterState>>,
    workspace_root: Option<PathBuf>,
    sink: Option<DebugEventSink>,
    session: Arc<Mutex<DebugSessionSnapshot>>,
    next_breakpoint: AtomicU64,
}

struct DebugAdapterState {
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
    pending: Mutex<HashMap<u64, mpsc::Sender<Result<Value, CoreError>>>>,
    next_id: AtomicU64,
    closed: Mutex<bool>,
    session: Arc<Mutex<DebugSessionSnapshot>>,
    sink: Mutex<Option<DebugEventSink>>,
    events: Mutex<VecDeque<Value>>,
}

impl DebugManager {
    pub fn new(workspace_root: Option<PathBuf>, sink: Option<DebugEventSink>) -> Self {
        Self {
            adapter: None,
            workspace_root,
            sink,
            session: Arc::new(Mutex::new(DebugSessionSnapshot::default())),
            next_breakpoint: AtomicU64::new(1),
        }
    }

    pub fn set_sink(&mut self, sink: DebugEventSink) {
        self.sink = Some(sink.clone());
        if let Some(adapter) = &self.adapter {
            if let Ok(mut slot) = adapter.sink.lock() {
                *slot = Some(sink);
            }
        }
    }

    pub fn set_workspace_root(&mut self, root: PathBuf) {
        self.workspace_root = Some(root);
    }

    pub fn bootstrap(&self) -> DebugBootstrap {
        DebugBootstrap::default()
    }

    pub fn bootstrap_with_debuggers(
        mut bootstrap: DebugBootstrap,
        debuggers: Vec<lumina_protocol::PluginDebuggerContribution>,
    ) -> DebugBootstrap {
        bootstrap.debuggers = debuggers.clone();
        if let Some(debugger) = debuggers.first() {
            bootstrap.adapter = debugger.adapter.clone();
            bootstrap.adapter_label = debugger.name.clone();
            bootstrap.supports_launch = debugger.supports_launch;
            bootstrap.supports_attach = debugger.supports_attach;
        }
        bootstrap
    }

    pub fn snapshot(&self) -> DebugSessionSnapshot {
        self.session.lock().map(|s| s.clone()).unwrap_or_default()
    }

    fn emit(&self, event: DebugEvent) {
        if let Some(sink) = &self.sink {
            sink(event);
        }
    }

    fn publish(&self) {
        let snapshot = self.snapshot();
        self.emit(DebugEvent::Session { session: snapshot });
    }

    fn update(&self, f: impl FnOnce(&mut DebugSessionSnapshot)) {
        if let Ok(mut session) = self.session.lock() {
            f(&mut session);
        }
        self.publish();
    }

    fn connected(&self) -> bool {
        self.adapter
            .as_ref()
            .map(|a| a.connected())
            .unwrap_or(false)
    }

    fn request(&self, command: &str, arguments: Value) -> Result<Value, CoreError> {
        self.adapter
            .as_ref()
            .ok_or_else(|| CoreError::new("debugAdapterClosed", "Debug adapter is not running"))?
            .request(command, arguments)
    }

    pub fn start(
        &mut self,
        configuration: Option<DebugConfiguration>,
        source_path: Option<String>,
    ) -> Result<DebugSessionSnapshot, CoreError> {
        if matches!(
            self.snapshot().status.as_str(),
            "launching" | "configuring" | "running" | "stopped"
        ) {
            return Err(CoreError::new(
                "debugAlreadyRunning",
                "A debug session is already running",
            ));
        }
        let existing_breakpoints = self.snapshot().breakpoints;
        let mut config = configuration.unwrap_or_else(default_configuration);
        if config.adapter.trim().is_empty() {
            config.adapter = "mock".to_string();
        }
        if config.request.trim().is_empty() {
            config.request = "launch".to_string();
        }
        if let Some(path) = source_path.as_ref().filter(|p| !p.trim().is_empty()) {
            if config.program.is_none() || config.program.as_deref() == Some("${file}") {
                config.program = Some(path.clone());
            }
        }
        config.program = Some(self.resolve_template(config.program.as_deref().unwrap_or("")));
        config.cwd = config.cwd.map(|cwd| self.resolve_template(&cwd));

        let session_id = format!(
            "debug-{}",
            self.next_breakpoint.fetch_add(1, Ordering::Relaxed)
        );
        self.update(|session| {
            *session = DebugSessionSnapshot {
                session_id: Some(session_id.clone()),
                status: "launching".to_string(),
                configuration: Some(config.clone()),
                breakpoints: existing_breakpoints,
                ..DebugSessionSnapshot::default()
            };
        });

        let adapter =
            DebugAdapterState::spawn(&config, Arc::clone(&self.session), self.sink.clone())?;
        self.adapter = Some(adapter);

        let result = (|| -> Result<(), CoreError> {
            let initialize = self.request(
                "initialize",
                json!({
                    "clientID": "lumina",
                    "clientName": "LUMINA Agent IDE",
                    "adapterID": config.adapter,
                    "linesStartAt1": true,
                    "columnsStartAt1": true,
                    "pathFormat": "path",
                    "supportsVariableType": true,
                    "supportsRunInTerminalRequest": false
                }),
            )?;
            let caps = initialize
                .get("body")
                .map(parse_capabilities)
                .unwrap_or_default();
            self.update(|session| {
                session.capabilities = caps;
                session.status = "configuring".to_string();
            });

            self.push_all_breakpoints()?;

            let launch_args = json!({
                "program": config.program.clone().unwrap_or_default(),
                "cwd": config.cwd.clone().unwrap_or_default(),
                "args": config.args.clone(),
                "env": config.env.iter().map(|e| json!({"name": e.name, "value": e.value})).collect::<Vec<_>>(),
                "stopOnEntry": config.stop_on_entry,
                "sourcePath": config.program.clone().unwrap_or_default(),
            });
            let command = if config.request == "attach" {
                "attach"
            } else {
                "launch"
            };
            self.request(command, launch_args)?;
            self.request("configurationDone", json!({}))?;
            Ok(())
        })();

        if let Err(error) = result {
            self.update(|session| {
                session.status = "failed".to_string();
                session.error = Some(error.message.clone());
            });
            if let Some(adapter) = self.adapter.take() {
                adapter.close();
            }
            return Err(error);
        }

        thread::sleep(Duration::from_millis(40));
        if let Err(error) = self.refresh_from_adapter() {
            self.update(|session| session.error = Some(error.message));
        }
        Ok(self.snapshot())
    }

    fn push_all_breakpoints(&self) -> Result<(), CoreError> {
        let breakpoints = self.snapshot().breakpoints;
        let mut by_path: HashMap<String, Vec<DebugBreakpoint>> = HashMap::new();
        for bp in breakpoints {
            by_path.entry(bp.source_path.clone()).or_default().push(bp);
        }
        for (path, items) in by_path {
            let lines: Vec<Value> = items
                .iter()
                .map(|bp| {
                    json!({
                        "line": bp.line,
                        "condition": bp.condition,
                        "hitCondition": bp.hit_condition,
                        "logMessage": bp.log_message,
                    })
                })
                .collect();
            let _ = self.request(
                "setBreakpoints",
                json!({ "source": { "path": path }, "breakpoints": lines }),
            )?;
        }
        Ok(())
    }

    pub fn stop(&mut self) -> Result<DebugSessionSnapshot, CoreError> {
        if self.snapshot().session_id.is_none() {
            return Ok(self.snapshot());
        }
        if self.connected() {
            let _ = self.request("disconnect", json!({ "terminateDebuggee": true }));
        }
        if let Some(adapter) = self.adapter.take() {
            adapter.close();
        }
        self.update(|session| {
            session.status = "terminated".to_string();
            session.threads.clear();
            session.stack_frames.clear();
            session.scopes.clear();
            session.variables.clear();
        });
        Ok(self.snapshot())
    }

    pub fn continue_thread(
        &mut self,
        thread_id: Option<i64>,
    ) -> Result<DebugSessionSnapshot, CoreError> {
        let thread_id = self.resolve_thread(thread_id)?;
        self.request("continue", json!({ "threadId": thread_id }))?;
        self.after_resume()?;
        Ok(self.snapshot())
    }

    pub fn pause_thread(
        &mut self,
        thread_id: Option<i64>,
    ) -> Result<DebugSessionSnapshot, CoreError> {
        let thread_id = self.resolve_thread(thread_id)?;
        self.request("pause", json!({ "threadId": thread_id }))?;
        thread::sleep(Duration::from_millis(40));
        self.refresh_from_adapter()?;
        Ok(self.snapshot())
    }

    pub fn step(
        &mut self,
        command: &str,
        thread_id: Option<i64>,
    ) -> Result<DebugSessionSnapshot, CoreError> {
        let thread_id = self.resolve_thread(thread_id)?;
        self.request(command, json!({ "threadId": thread_id }))?;
        self.after_resume()?;
        Ok(self.snapshot())
    }

    fn after_resume(&self) -> Result<(), CoreError> {
        self.update(|session| session.status = "running".to_string());
        thread::sleep(Duration::from_millis(40));
        let status = self.snapshot().status;
        if status == "terminated" || status == "failed" {
            self.update(|session| {
                session.threads.clear();
                session.stack_frames.clear();
                session.scopes.clear();
                session.variables.clear();
            });
            return Ok(());
        }
        self.refresh_from_adapter()
    }

    pub fn set_breakpoint(
        &mut self,
        source_path: String,
        line: u32,
        condition: Option<String>,
    ) -> Result<Vec<DebugBreakpoint>, CoreError> {
        if line == 0 {
            return Err(CoreError::new(
                "debugInvalidBreakpoint",
                "Line must be at least 1",
            ));
        }
        let id = {
            let existing = self
                .snapshot()
                .breakpoints
                .into_iter()
                .find(|bp| bp.source_path == source_path && bp.line == line);
            match existing {
                Some(bp) => bp.id,
                None => format!(
                    "bp-{}",
                    self.next_breakpoint.fetch_add(1, Ordering::Relaxed)
                ),
            }
        };
        let active = matches!(
            self.snapshot().status.as_str(),
            "configuring" | "running" | "stopped"
        );
        let mut verified = false;
        if active && self.connected() {
            let snapshot = self.snapshot();
            let mut lines: Vec<Value> = snapshot
                .breakpoints
                .iter()
                .filter(|bp| bp.source_path == source_path && bp.id != id)
                .map(|bp| {
                    json!({
                        "line": bp.line,
                        "condition": bp.condition,
                        "hitCondition": bp.hit_condition,
                        "logMessage": bp.log_message,
                    })
                })
                .collect();
            lines.push(json!({ "line": line, "condition": condition }));
            let response = self.request(
                "setBreakpoints",
                json!({ "source": { "path": source_path }, "breakpoints": lines }),
            )?;
            verified = response
                .get("body")
                .and_then(|b| b.get("breakpoints"))
                .and_then(Value::as_array)
                .and_then(|items| items.last())
                .and_then(|item| item.get("verified"))
                .and_then(Value::as_bool)
                .unwrap_or(true);
        }
        let mut breakpoints = self.snapshot().breakpoints;
        if let Some(existing) = breakpoints
            .iter_mut()
            .find(|bp| bp.source_path == source_path && bp.line == line)
        {
            existing.condition = condition;
            existing.verified = verified;
        } else {
            breakpoints.push(DebugBreakpoint {
                id,
                source_path,
                line,
                column: None,
                condition,
                hit_condition: None,
                log_message: None,
                verified,
            });
        }
        self.update(|session| session.breakpoints = breakpoints.clone());
        self.emit(DebugEvent::Breakpoints {
            breakpoints: breakpoints.clone(),
        });
        Ok(breakpoints)
    }

    pub fn remove_breakpoint(
        &mut self,
        breakpoint_id: &str,
    ) -> Result<Vec<DebugBreakpoint>, CoreError> {
        let breakpoints = self.snapshot().breakpoints;
        let removed = breakpoints
            .iter()
            .find(|bp| bp.id == breakpoint_id)
            .cloned();
        let mut remaining = breakpoints;
        remaining.retain(|bp| bp.id != breakpoint_id);
        if let Some(removed) = removed {
            if self.connected() {
                let lines: Vec<Value> = remaining
                    .iter()
                    .filter(|bp| bp.source_path == removed.source_path)
                    .map(|bp| json!({ "line": bp.line }))
                    .collect();
                let _ = self.request(
                    "setBreakpoints",
                    json!({ "source": { "path": removed.source_path }, "breakpoints": lines }),
                );
            }
        }
        self.update(|session| session.breakpoints = remaining.clone());
        self.emit(DebugEvent::Breakpoints {
            breakpoints: remaining.clone(),
        });
        Ok(remaining)
    }

    pub fn select_frame(&mut self, frame_id: i64) -> Result<DebugSessionSnapshot, CoreError> {
        self.update(|session| session.active_frame_id = Some(frame_id));
        self.load_frame_scope(frame_id)?;
        Ok(self.snapshot())
    }

    pub fn evaluate(
        &mut self,
        expression: String,
        frame_id: Option<i64>,
    ) -> Result<String, CoreError> {
        let response = self.request(
            "evaluate",
            json!({ "expression": expression, "frameId": frame_id, "context": "repl" }),
        )?;
        Ok(response
            .pointer("/body/result")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string())
    }

    fn load_frame_scope(&self, frame_id: i64) -> Result<(), CoreError> {
        if !self.connected() {
            return Ok(());
        }
        let scopes_response = self.request("scopes", json!({ "frameId": frame_id }))?;
        let scopes = parse_scopes(&scopes_response);
        let variables_ref = scopes.first().map(|s| s.variables_reference).unwrap_or(0);
        let variables = if variables_ref > 0 {
            self.request("variables", json!({ "variablesReference": variables_ref }))
                .ok()
                .map(|response| parse_variables(&response))
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        self.update(|session| {
            session.scopes = scopes;
            session.variables = variables;
        });
        Ok(())
    }

    fn refresh_from_adapter(&self) -> Result<(), CoreError> {
        if !self.connected() {
            return Ok(());
        }
        let status = self.snapshot().status;
        if status == "terminated" || status == "failed" {
            self.update(|session| {
                session.threads.clear();
                session.stack_frames.clear();
                session.scopes.clear();
                session.variables.clear();
            });
            return Ok(());
        }
        let threads_response = match self.request("threads", json!({})) {
            Ok(value) => value,
            Err(_) if self.snapshot().status == "terminated" => return Ok(()),
            Err(error) => return Err(error),
        };
        let threads = parse_threads(&threads_response);
        if threads.is_empty() {
            self.update(|session| {
                session.threads.clear();
                session.active_thread_id = None;
                session.stack_frames.clear();
                session.scopes.clear();
                session.variables.clear();
            });
            return Ok(());
        }
        let active_thread_id = self
            .snapshot()
            .active_thread_id
            .filter(|id| threads.iter().any(|t| t.id == *id))
            .unwrap_or(threads[0].id);
        let stack_response = self.request("stackTrace", json!({ "threadId": active_thread_id }))?;
        let stack_frames = parse_stack_frames(&stack_response, active_thread_id);
        let active_frame_id = stack_frames.first().map(|frame| frame.id);
        self.update(|session| {
            session.threads = threads;
            session.active_thread_id = Some(active_thread_id);
            session.stack_frames = stack_frames;
            session.active_frame_id = active_frame_id;
        });
        if let Some(frame_id) = active_frame_id {
            self.load_frame_scope(frame_id)?;
        }
        Ok(())
    }

    fn resolve_thread(&self, thread_id: Option<i64>) -> Result<i64, CoreError> {
        if let Some(id) = thread_id {
            return Ok(id);
        }
        self.snapshot()
            .active_thread_id
            .or_else(|| self.snapshot().threads.first().map(|t| t.id))
            .ok_or_else(|| CoreError::new("debugNoThread", "No debug thread is available"))
    }

    fn resolve_template(&self, value: &str) -> String {
        if value == "${file}" || value.is_empty() {
            return value.to_string();
        }
        if value == "${workspace}" {
            return self
                .workspace_root
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_else(|| value.to_string());
        }
        value.to_string()
    }
}

impl DebugAdapterState {
    fn spawn(
        config: &DebugConfiguration,
        session: Arc<Mutex<DebugSessionSnapshot>>,
        sink: Option<DebugEventSink>,
    ) -> Result<Arc<Self>, CoreError> {
        let mut command = build_adapter_command(config)?;
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(cwd) = &config.cwd {
            if !cwd.starts_with("${") && Path::new(cwd).is_dir() {
                command.current_dir(cwd);
            }
        }
        crate::hide_console_window(&mut command);
        let mut child = command.spawn().map_err(|e| {
            CoreError::new(
                "debugAdapterSpawn",
                format!("Unable to start Mock DAP: {e}"),
            )
        })?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| CoreError::new("debugAdapterSpawn", "Mock DAP stdin is unavailable"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| CoreError::new("debugAdapterSpawn", "Mock DAP stdout is unavailable"))?;
        let stderr = child.stderr.take();

        let state = Arc::new(Self {
            child: Mutex::new(Some(child)),
            stdin: Mutex::new(Some(stdin)),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            closed: Mutex::new(false),
            session,
            sink: Mutex::new(sink),
            events: Mutex::new(VecDeque::new()),
        });

        let reader_state = Arc::clone(&state);
        thread::Builder::new()
            .name("lumina-dap-reader".to_string())
            .spawn(move || reader_state.reader_loop(stdout))
            .map_err(|e| {
                CoreError::new(
                    "debugAdapterThread",
                    format!("Unable to start DAP reader: {e}"),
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
        Ok(state)
    }

    fn connected(&self) -> bool {
        let closed = self.closed.lock().map(|c| *c).unwrap_or(true);
        !closed
            && self.stdin.lock().map(|s| s.is_some()).unwrap_or(false)
            && self.child.lock().map(|c| c.is_some()).unwrap_or(false)
    }

    fn write_message(&self, message: &Value) -> Result<(), CoreError> {
        let payload = serde_json::to_string(message).map_err(|e| {
            CoreError::new(
                "debugAdapterEncode",
                format!("Unable to encode DAP request: {e}"),
            )
        })?;
        let mut guard = self
            .stdin
            .lock()
            .map_err(|_| CoreError::new("debugAdapterLock", "Debug adapter stdin lock poisoned"))?;
        let stdin = guard
            .as_mut()
            .ok_or_else(|| CoreError::new("debugAdapterClosed", "Debug adapter is not running"))?;
        write!(
            stdin,
            "Content-Length: {}\r\n\r\n{}",
            payload.len(),
            payload
        )
        .and_then(|_| stdin.flush())
        .map_err(|e| {
            CoreError::new(
                "debugAdapterWrite",
                format!("Unable to write DAP request: {e}"),
            )
        })
    }

    fn request(&self, command: &str, arguments: Value) -> Result<Value, CoreError> {
        if !self.connected() {
            return Err(CoreError::new(
                "debugAdapterClosed",
                "Debug adapter is not running",
            ));
        }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending
            .lock()
            .map_err(|_| CoreError::new("debugAdapterLock", "Debug adapter pending lock poisoned"))?
            .insert(id, tx);
        if let Err(error) = self.write_message(&json!({
            "seq": id,
            "type": "request",
            "command": command,
            "arguments": arguments
        })) {
            if let Ok(mut pending) = self.pending.lock() {
                pending.remove(&id);
            }
            return Err(error);
        }
        match rx.recv_timeout(REQUEST_TIMEOUT) {
            Ok(result) => result,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(mut pending) = self.pending.lock() {
                    pending.remove(&id);
                }
                Err(CoreError::new(
                    "debugAdapterTimeout",
                    format!("Debug adapter request timed out: {command}"),
                ))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(CoreError::new(
                "debugAdapterClosed",
                "Debug adapter exited before responding",
            )),
        }
    }

    fn reader_loop(self: Arc<Self>, stdout: impl Read) {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut content_length: Option<usize> = None;
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) => return self.mark_closed(),
                    Ok(_) => {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            break;
                        }
                        if let Some(rest) = trimmed.strip_prefix("Content-Length:") {
                            content_length = rest.trim().parse::<usize>().ok();
                        }
                    }
                    Err(_) => return self.mark_closed(),
                }
            }
            let Some(length) = content_length else {
                continue;
            };
            let mut payload = vec![0u8; length];
            if reader.read_exact(&mut payload).is_err() {
                return self.mark_closed();
            }
            let Ok(message) = serde_json::from_slice::<Value>(&payload) else {
                continue;
            };
            self.handle_message(message);
        }
    }

    fn mark_closed(&self) {
        if let Ok(mut closed) = self.closed.lock() {
            *closed = true;
        }
        if let Ok(mut stdin) = self.stdin.lock() {
            *stdin = None;
        }
        if let Ok(mut pending) = self.pending.lock() {
            for (_, sender) in pending.drain() {
                let _ = sender.send(Err(CoreError::new(
                    "debugAdapterClosed",
                    "Debug adapter closed its output stream",
                )));
            }
        }
        let status = self
            .session
            .lock()
            .map(|s| s.status.clone())
            .unwrap_or_default();
        if status != "terminated" && status != "failed" && status != "idle" {
            self.update_session("terminated", None);
        }
    }

    fn handle_message(&self, message: Value) {
        let kind = message
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or_default();
        match kind {
            "response" => {
                let Some(id) = message.get("request_seq").and_then(Value::as_u64) else {
                    return;
                };
                let sender = self
                    .pending
                    .lock()
                    .ok()
                    .and_then(|mut pending| pending.remove(&id));
                let Some(sender) = sender else { return };
                if message.get("success").and_then(Value::as_bool) == Some(false) {
                    let text = message
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("Debug adapter returned an error")
                        .to_string();
                    let _ = sender.send(Err(CoreError::new("debugAdapterError", text)));
                } else {
                    let _ = sender.send(Ok(message));
                }
            }
            "event" => self.handle_event(message),
            _ => {}
        }
    }

    fn handle_event(&self, message: Value) {
        let event = message
            .get("event")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let body = message.get("body").cloned().unwrap_or(Value::Null);
        match event.as_str() {
            "stopped" => {
                let reason = body
                    .get("reason")
                    .and_then(Value::as_str)
                    .unwrap_or("pause")
                    .to_string();
                let description = body
                    .get("description")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned);
                if let Ok(mut session) = self.session.lock() {
                    session.status = "stopped".to_string();
                    session.error = None;
                }
                self.push_event(
                    json!({ "event": "stopped", "reason": reason, "description": description }),
                );
                self.emit_session();
            }
            "terminated" | "exited" => {
                if let Ok(mut session) = self.session.lock() {
                    session.status = "terminated".to_string();
                }
                self.emit_session();
            }
            "output" => {
                let category = body
                    .get("category")
                    .and_then(Value::as_str)
                    .unwrap_or("console")
                    .to_string();
                let text = body
                    .get("output")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                if !text.is_empty() {
                    self.append_output(&category, &text);
                }
            }
            "initialized" | "breakpoint" => {
                self.push_event(json!({ "event": event }));
            }
            _ => {}
        }
    }

    fn push_event(&self, event: Value) {
        if let Ok(mut events) = self.events.lock() {
            if events.len() < 128 {
                events.push_back(event);
            }
        }
    }

    fn emit_session(&self) {
        let snapshot = self.session.lock().map(|s| s.clone()).unwrap_or_default();
        let sink = self.sink.lock().ok().and_then(|s| s.clone());
        if let Some(sink) = sink {
            sink(DebugEvent::Session { session: snapshot });
        }
    }

    fn update_session(&self, status: &str, error: Option<String>) {
        if let Ok(mut session) = self.session.lock() {
            session.status = status.to_string();
            if error.is_some() {
                session.error = error;
            }
        }
        self.emit_session();
    }

    fn append_output(&self, category: &str, text: &str) {
        if let Ok(mut session) = self.session.lock() {
            session.output.push(DebugOutputEntry {
                category: category.to_string(),
                text: text.to_string(),
            });
            let mut total: usize = session.output.iter().map(|o| o.text.len()).sum();
            while total > MAX_OUTPUT && session.output.len() > 1 {
                if let Some(removed) = session.output.first() {
                    total = total.saturating_sub(removed.text.len());
                }
                session.output.remove(0);
            }
        }
        let session_id = self
            .session
            .lock()
            .ok()
            .and_then(|s| s.session_id.clone())
            .unwrap_or_default();
        let sink = self.sink.lock().ok().and_then(|s| s.clone());
        if let Some(sink) = sink {
            sink(DebugEvent::Output {
                session_id,
                category: category.to_string(),
                text: text.to_string(),
            });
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

fn default_configuration() -> DebugConfiguration {
    DebugBootstrap::default()
        .configurations
        .into_iter()
        .next()
        .unwrap_or(DebugConfiguration {
            id: "mock-launch".to_string(),
            name: "Mock DAP: Current File".to_string(),
            request: "launch".to_string(),
            adapter: "mock".to_string(),
            program: Some("${file}".to_string()),
            cwd: Some("${workspace}".to_string()),
            args: Vec::new(),
            env: Vec::new(),
            stop_on_entry: true,
            adapter_command: None,
            adapter_args: Vec::new(),
            adapter_env: Vec::new(),
        })
}

fn build_adapter_command(config: &DebugConfiguration) -> Result<Command, CoreError> {
    let mut command = if let Some(program) = config
        .adapter_command
        .as_ref()
        .filter(|value| !value.trim().is_empty())
    {
        let mut command = Command::new(program);
        command.args(&config.adapter_args);
        command
    } else if config.adapter == "mock" || config.adapter.is_empty() {
        let script = resolve_mock_adapter_script()?;
        let mut command = Command::new("node");
        command.arg(&script);
        command
    } else {
        // First-party plugin adapter command resolution. The plugin contribution
        // supplies the command/args; environment variables are carried through
        // the generic DebugConfiguration instead of being hardcoded here.
        match config.adapter.as_str() {
            "debugpy" => resolve_debugpy_command()?,
            other => {
                if let Ok(explicit) =
                    std::env::var(format!("LUMINA_ADAPTER_{}", other.to_ascii_uppercase()))
                {
                    let mut parts = explicit.split_whitespace();
                    let program = parts.next().ok_or_else(|| {
                        CoreError::new("debugAdapterInvalid", "Adapter command is empty")
                    })?;
                    let mut command = Command::new(program);
                    command.args(parts);
                    command
                } else {
                    return Err(CoreError::new(
                        "debugAdapterUnsupported",
                        format!("No adapter command is registered for {other}"),
                    ));
                }
            }
        }
    };
    for variable in &config.adapter_env {
        command.env(&variable.name, &variable.value);
    }
    Ok(command)
}

fn resolve_debugpy_command() -> Result<Command, CoreError> {
    let python = std::env::var("LUMINA_PYTHON").unwrap_or_else(|_| "python".to_string());
    let mut command = Command::new(python);
    command.arg("-m").arg("debugpy.adapter");
    // debugpy adapter accepts DAP over stdio when launched without --listen/--port.
    Ok(command)
}
fn resolve_mock_adapter_script() -> Result<PathBuf, CoreError> {
    if let Ok(explicit) = std::env::var("LUMINA_MOCK_DAP") {
        let path = PathBuf::from(explicit);
        if path.is_file() {
            return Ok(path);
        }
    }
    let mut candidates = Vec::new();
    candidates.push(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("scripts")
            .join("mock-dap-adapter.mjs"),
    );
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("scripts").join("mock-dap-adapter.mjs"));
        candidates.push(
            cwd.join("..")
                .join("..")
                .join("scripts")
                .join("mock-dap-adapter.mjs"),
        );
    }
    for candidate in candidates {
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    Err(CoreError::new(
        "debugAdapterMissing",
        "Mock DAP adapter script was not found (scripts/mock-dap-adapter.mjs)",
    ))
}

fn parse_capabilities(body: &Value) -> Vec<String> {
    let Some(map) = body.as_object() else {
        return Vec::new();
    };
    map.iter()
        .filter_map(|(key, value)| {
            if value.as_bool() == Some(true) {
                Some(key.clone())
            } else {
                None
            }
        })
        .collect()
}

fn parse_threads(response: &Value) -> Vec<DebugThread> {
    response
        .pointer("/body/threads")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let id = item.get("id").and_then(Value::as_i64)?;
                    let name = item
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("Thread")
                        .to_string();
                    Some(DebugThread {
                        id,
                        name,
                        stopped: item
                            .get("stopped")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn parse_stack_frames(response: &Value, thread_id: i64) -> Vec<DebugStackFrame> {
    response
        .pointer("/body/stackFrames")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let id = item.get("id").and_then(Value::as_i64)?;
                    let name = item
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("frame")
                        .to_string();
                    let line = item.get("line").and_then(Value::as_u64).unwrap_or(1) as u32;
                    let column = item.get("column").and_then(Value::as_u64).unwrap_or(1) as u32;
                    let source = item.get("source").and_then(|s| {
                        let name = s.get("name").and_then(Value::as_str).unwrap_or("source");
                        let path = s.get("path").and_then(Value::as_str);
                        Some(DebugSource {
                            name: name.to_string(),
                            path: path.map(ToOwned::to_owned),
                            line,
                            column,
                        })
                    });
                    Some(DebugStackFrame {
                        id,
                        thread_id,
                        name,
                        source,
                        line,
                        column,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn parse_scopes(response: &Value) -> Vec<DebugScope> {
    response
        .pointer("/body/scopes")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let name = item.get("name").and_then(Value::as_str)?.to_string();
                    let variables_reference = item
                        .get("variablesReference")
                        .and_then(Value::as_i64)
                        .unwrap_or(0);
                    Some(DebugScope {
                        name,
                        variables_reference,
                        expensive: item
                            .get("expensive")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn parse_variables(response: &Value) -> Vec<DebugVariable> {
    response
        .pointer("/body/variables")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .take(MAX_VARIABLES)
                .filter_map(|item| {
                    let name = item.get("name").and_then(Value::as_str)?.to_string();
                    let value = item
                        .get("value")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string();
                    Some(DebugVariable {
                        name,
                        value,
                        kind: item
                            .get("type")
                            .and_then(Value::as_str)
                            .map(ToOwned::to_owned),
                        variables_reference: item
                            .get("variablesReference")
                            .and_then(Value::as_i64)
                            .unwrap_or(0),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_threads_and_variables() {
        let threads =
            parse_threads(&json!({ "body": { "threads": [{ "id": 1, "name": "Main" }] } }));
        assert_eq!(threads.len(), 1);
        assert_eq!(threads[0].name, "Main");
        let variables = parse_variables(&json!({
            "body": { "variables": [{ "name": "x", "value": "1", "type": "number", "variablesReference": 0 }] }
        }));
        assert_eq!(variables[0].name, "x");
        assert_eq!(variables[0].value, "1");
    }

    #[test]
    fn mock_session_roundtrip() {
        let mut manager = DebugManager::new(Some(std::env::current_dir().unwrap()), None);
        let bootstrap = manager.bootstrap();
        assert!(bootstrap.available);
        let config = bootstrap.configurations[0].clone();
        manager
            .set_breakpoint("scripts/mock-dap-adapter.mjs".to_string(), 3, None)
            .unwrap();
        let snapshot = manager.start(Some(config), None).unwrap();
        assert_eq!(snapshot.status, "stopped");
        assert!(!snapshot.threads.is_empty());
        assert!(!snapshot.stack_frames.is_empty());
        assert!(!snapshot.variables.is_empty());
        let continued = manager.continue_thread(None).unwrap();
        assert!(matches!(
            continued.status.as_str(),
            "stopped" | "terminated"
        ));
        let _ = manager.stop();
    }
}
