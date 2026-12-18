use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use lumina_protocol::{
    CoreError, TerminalCreateResult, TerminalExecResult, TerminalOwner, TerminalReadResult,
    TerminalSessionEvent, TerminalSessionInfo,
};
use portable_pty::{Child, ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

pub type TerminalSessionSink = Arc<dyn Fn(TerminalSessionEvent) + Send + Sync + 'static>;

const MAX_SCROLLBACK_BYTES: usize = 2 * 1024 * 1024;
const DEFAULT_READ_BYTES: u32 = 256 * 1024;
const MAX_READ_BYTES: u32 = 2 * 1024 * 1024;
const EXEC_POLL_INTERVAL: Duration = Duration::from_millis(30);
const EXEC_DEFAULT_TIMEOUT_MS: u64 = 120_000;

struct SessionState {
    id: String,
    chunks: VecDeque<(u64, Vec<u8>)>,
    next_seq: u64,
    buffered_bytes: usize,
    running: bool,
    exit_code: Option<i32>,
    title: String,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    owner: TerminalOwner,
    canceled: bool,
}

struct TerminalSession {
    state: Arc<Mutex<SessionState>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    shell: String,
    created_at_ms: f64,
}

impl TerminalSession {
    fn info(&self, id: &str) -> TerminalSessionInfo {
        let state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        TerminalSessionInfo {
            id: id.to_string(),
            title: state.title.clone(),
            owner: state.owner,
            shell: self.shell.clone(),
            cwd: state.cwd.clone(),
            cols: state.cols,
            rows: state.rows,
            running: state.running,
            exit_code: state.exit_code,
            created_at_ms: self.created_at_ms,
        }
    }
}

pub struct TerminalManager {
    sessions: Mutex<HashMap<String, Arc<TerminalSession>>>,
    next_id: AtomicU64,
    sink: Mutex<Option<TerminalSessionSink>>,
    default_cwd: Mutex<Option<PathBuf>>,
}

impl TerminalManager {
    pub fn new() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            sink: Mutex::new(None),
            default_cwd: Mutex::new(std::env::current_dir().ok().filter(|p| p.is_dir())),
        }
    }

    pub fn set_sink(&self, sink: TerminalSessionSink) {
        if let Ok(mut slot) = self.sink.lock() {
            *slot = Some(sink);
        }
    }

    pub fn set_default_cwd(&self, cwd: Option<PathBuf>) {
        if let Ok(mut slot) = self.default_cwd.lock() {
            *slot = cwd.filter(|p| p.is_dir());
        }
    }

    fn emit(&self, event: TerminalSessionEvent) {
        if let Ok(slot) = self.sink.lock() {
            if let Some(sink) = slot.as_ref() {
                sink(event);
            }
        }
    }

    fn resolve_cwd(&self, requested: Option<String>) -> Option<PathBuf> {
        requested
            .filter(|value| !value.trim().is_empty())
            .map(PathBuf::from)
            .filter(|path| path.is_dir())
            .or_else(|| {
                self.default_cwd
                    .lock()
                    .ok()
                    .and_then(|cwd| cwd.clone())
                    .filter(|path| path.is_dir())
            })
            .or_else(|| std::env::current_dir().ok().filter(|path| path.is_dir()))
    }

    fn insert_session(
        &self,
        id: String,
        session: Arc<TerminalSession>,
    ) -> Result<TerminalSessionInfo, CoreError> {
        self.sessions
            .lock()
            .map_err(|_| CoreError::new("terminalLocked", "Terminal state is unavailable"))?
            .insert(id.clone(), session.clone());
        Ok(session.info(&id))
    }

    pub fn create(
        &self,
        cwd: Option<String>,
        shell: Option<String>,
        cols: u16,
        rows: u16,
        owner: TerminalOwner,
        title: Option<String>,
    ) -> Result<TerminalCreateResult, CoreError> {
        let cols = cols.max(20);
        let rows = rows.max(4);
        let resolved_cwd = self.resolve_cwd(cwd);
        let (program, shell_label) = resolve_shell(shell.as_deref())?;
        let session_title = title
            .filter(|value| !value.trim().is_empty())
            .unwrap_or_else(|| {
                if owner == TerminalOwner::Agent {
                    format!("Agent · {shell_label}")
                } else {
                    format!("{shell_label} · Terminal")
                }
            });
        let id = format!("term-{}", self.next_id.fetch_add(1, Ordering::Relaxed));
        let (session, child) = spawn_session(
            id.clone(),
            program,
            Vec::new(),
            resolved_cwd,
            shell_label,
            cols,
            rows,
            owner,
            session_title,
            self.sink.lock().ok().and_then(|slot| slot.clone()),
        )?;
        self.spawn_waiter(id.clone(), Arc::clone(&session), child);
        let info = self.insert_session(id.clone(), session)?;
        self.emit(TerminalSessionEvent::Created {
            session: info.clone(),
        });
        Ok(TerminalCreateResult { session: info })
    }

    fn spawn_waiter(
        &self,
        id: String,
        session: Arc<TerminalSession>,
        mut child: Box<dyn Child + Send + Sync>,
    ) {
        let sink = self.sink.lock().ok().and_then(|slot| slot.clone());
        let state = Arc::clone(&session.state);
        let _ = thread::Builder::new()
            .name("lumina-terminal-waiter".to_string())
            .spawn(move || {
                let status = child.wait();
                let exit_code = status.ok().map(|status| status.exit_code() as i32);
                let canceled = {
                    let mut guard = state.lock().unwrap_or_else(|p| p.into_inner());
                    guard.running = false;
                    guard.exit_code = exit_code;
                    guard.canceled
                };
                if let Some(sink) = sink {
                    sink(TerminalSessionEvent::Exit {
                        session_id: id,
                        exit_code,
                        canceled,
                    });
                }
            });
    }

    pub fn list(&self) -> Vec<TerminalSessionInfo> {
        let Ok(sessions) = self.sessions.lock() else {
            return Vec::new();
        };
        let mut list: Vec<_> = sessions
            .iter()
            .map(|(id, session)| (session.created_at_ms, session.info(id)))
            .collect();
        list.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        list.into_iter().map(|(_, info)| info).collect()
    }

    fn session(&self, id: &str) -> Result<Arc<TerminalSession>, CoreError> {
        self.sessions
            .lock()
            .map_err(|_| CoreError::new("terminalLocked", "Terminal state is unavailable"))?
            .get(id)
            .cloned()
            .ok_or_else(|| {
                CoreError::new(
                    "terminalNotFound",
                    format!("Terminal session not found: {id}"),
                )
            })
    }

    fn session_id(&self, session: &Arc<TerminalSession>) -> Result<String, CoreError> {
        self.sessions
            .lock()
            .map_err(|_| CoreError::new("terminalLocked", "Terminal state is unavailable"))?
            .iter()
            .find(|(_, candidate)| Arc::ptr_eq(candidate, session))
            .map(|(id, _)| id.clone())
            .ok_or_else(|| {
                CoreError::new("terminalNotFound", "Terminal session is no longer active")
            })
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), CoreError> {
        let session = self.session(id)?;
        let bytes = decode_terminal_input(data)?;
        let mut writer = session
            .writer
            .lock()
            .map_err(|_| CoreError::new("terminalLocked", "Terminal writer is unavailable"))?;
        writer
            .write_all(&bytes)
            .and_then(|_| writer.flush())
            .map_err(|e| CoreError::new("terminalWrite", format!("Unable to write terminal: {e}")))
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), CoreError> {
        let session = self.session(id)?;
        let cols = cols.max(20);
        let rows = rows.max(4);
        session
            .master
            .lock()
            .map_err(|_| CoreError::new("terminalLocked", "Terminal PTY is unavailable"))?
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| {
                CoreError::new("terminalResize", format!("Unable to resize terminal: {e}"))
            })?;
        let mut state = session.state.lock().unwrap_or_else(|p| p.into_inner());
        state.cols = cols;
        state.rows = rows;
        Ok(())
    }

    pub fn kill(&self, id: &str) -> Result<(), CoreError> {
        let session = self.session(id)?;
        {
            let mut state = session.state.lock().unwrap_or_else(|p| p.into_inner());
            state.canceled = true;
        }
        if let Ok(mut killer) = session.killer.lock() {
            if let Err(error) = killer.kill() {
                // ConPTY can report os error 0 after the process is already gone.
                if error.raw_os_error() != Some(0) {
                    return Err(CoreError::new(
                        "terminalKill",
                        format!("Unable to stop terminal: {error}"),
                    ));
                }
            }
        }
        Ok(())
    }

    pub fn take_over(&self, id: &str) -> Result<TerminalSessionInfo, CoreError> {
        let session = self.session(id)?;
        {
            let mut state = session.state.lock().unwrap_or_else(|p| p.into_inner());
            state.owner = TerminalOwner::User;
            state.title = format!("{} · User", session.shell);
        }
        let info = session.info(id);
        self.emit(TerminalSessionEvent::Title {
            session_id: id.to_string(),
            title: info.title.clone(),
        });
        Ok(info)
    }

    pub fn read(
        &self,
        id: &str,
        after_seq: Option<u64>,
        max_bytes: Option<u32>,
    ) -> Result<TerminalReadResult, CoreError> {
        let session = self.session(id)?;
        let limit = max_bytes.unwrap_or(DEFAULT_READ_BYTES).min(MAX_READ_BYTES) as usize;
        let state = session
            .state
            .lock()
            .map_err(|_| CoreError::new("terminalLocked", "Terminal buffer is unavailable"))?;
        let start = after_seq.unwrap_or(0);
        let mut data = Vec::new();
        let mut last_seq = start;
        for (seq, chunk) in state.chunks.iter() {
            if *seq <= start {
                last_seq = last_seq.max(*seq);
                continue;
            }
            if data.len() + chunk.len() > limit {
                break;
            }
            data.extend_from_slice(chunk);
            last_seq = *seq;
        }
        Ok(TerminalReadResult {
            session_id: id.to_string(),
            data: base64::engine::general_purpose::STANDARD.encode(data),
            next_seq: last_seq,
            running: state.running,
            exit_code: state.exit_code,
        })
    }

    /// Execute one shell command in a PTY and return output plus the real shell
    /// exit code. The command is terminated with a unique shell-level sentinel so
    /// this also works for long-running interactive shells without killing them.
    pub fn exec(
        &self,
        session_id: Option<String>,
        cwd: Option<String>,
        command: String,
        timeout_ms: Option<u64>,
        owner: TerminalOwner,
    ) -> Result<TerminalExecResult, CoreError> {
        let command = command.trim().to_string();
        if command.is_empty() {
            return Err(CoreError::new("emptyCommand", "Command is empty"));
        }

        let session = match session_id {
            Some(id) => self.session(&id)?,
            None => {
                let result = self.create(
                    cwd,
                    None,
                    120,
                    30,
                    owner,
                    Some(if owner == TerminalOwner::Agent {
                        "Agent terminal".to_string()
                    } else {
                        "Terminal".to_string()
                    }),
                )?;
                self.session(&result.session.id)?
            }
        };
        let id = self.session_id(&session)?;
        let shell = session.shell.clone();
        let token = format!(
            "__LUMINA_DONE_{}__",
            self.next_id.fetch_add(1, Ordering::Relaxed)
        );
        let payload = shell_command_with_sentinel(&shell, &command, &token);

        let start = self.read(&id, None, Some(1))?.next_seq;
        self.write(&id, &payload)?;

        let timeout = Duration::from_millis(timeout_ms.unwrap_or(EXEC_DEFAULT_TIMEOUT_MS).max(100));
        let deadline = Instant::now() + timeout;
        let mut cursor = start;
        let mut output = String::new();
        let mut exit_code = None;
        let mut timed_out = false;

        loop {
            let read = self.read(&id, Some(cursor), Some(MAX_READ_BYTES))?;
            cursor = read.next_seq;
            if !read.data.is_empty() {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(&read.data)
                    .unwrap_or_default();
                output.push_str(&String::from_utf8_lossy(&bytes));
                if let Some(code) = find_sentinel(&output, &token) {
                    exit_code = Some(code);
                    output = strip_sentinel(&output, &token);
                    break;
                }
            }
            if !read.running {
                exit_code = read.exit_code;
                break;
            }
            if Instant::now() >= deadline {
                timed_out = true;
                let _ = self.kill(&id);
                break;
            }
            thread::sleep(EXEC_POLL_INTERVAL);
        }

        Ok(TerminalExecResult {
            session_id: id,
            command,
            output: normalize_terminal_text(&output),
            exit_code,
            timed_out,
            canceled: false,
        })
    }

    pub fn snapshot_events(&self, id: &str) -> Result<Vec<TerminalSessionEvent>, CoreError> {
        let session = self.session(id)?;
        let state = session.state.lock().unwrap_or_else(|p| p.into_inner());
        Ok(state
            .chunks
            .iter()
            .map(|(seq, bytes)| TerminalSessionEvent::Data {
                session_id: id.to_string(),
                seq: *seq,
                data: base64::engine::general_purpose::STANDARD.encode(bytes),
            })
            .collect())
    }

    pub fn close_all(&self) {
        let sessions: Vec<_> = self
            .sessions
            .lock()
            .map(|map| map.values().cloned().collect())
            .unwrap_or_default();
        for session in sessions {
            let _ = session.killer.lock().map(|mut killer| killer.kill());
        }
    }
}

impl Default for TerminalManager {
    fn default() -> Self {
        Self::new()
    }
}

#[allow(clippy::too_many_arguments)]
fn spawn_session(
    id: String,
    program: String,
    args: Vec<String>,
    cwd: Option<PathBuf>,
    shell_label: String,
    cols: u16,
    rows: u16,
    owner: TerminalOwner,
    title: String,
    sink: Option<TerminalSessionSink>,
) -> Result<(Arc<TerminalSession>, Box<dyn Child + Send + Sync>), CoreError> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| CoreError::new("terminalPtyOpen", format!("Unable to open PTY: {e}")))?;
    let mut builder = CommandBuilder::new(&program);
    for arg in &args {
        builder.arg(arg);
    }
    if let Some(cwd) = cwd.as_ref() {
        builder.cwd(cwd);
    }
    builder.env("TERM", "xterm-256color");
    builder.env("COLORTERM", "truecolor");
    if cfg!(windows) {
        builder.env("PYTHONIOENCODING", "utf-8");
    }
    let child = pair
        .slave
        .spawn_command(builder)
        .map_err(|e| CoreError::new("terminalSpawn", format!("Unable to start shell: {e}")))?;
    let killer = child.clone_killer();
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| CoreError::new("terminalReader", format!("Unable to read PTY: {e}")))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| CoreError::new("terminalWriter", format!("Unable to write PTY: {e}")))?;
    let state = Arc::new(Mutex::new(SessionState {
        id,
        chunks: VecDeque::new(),
        next_seq: 1,
        buffered_bytes: 0,
        running: true,
        exit_code: None,
        title,
        cwd: cwd.map(|path| path.to_string_lossy().into_owned()),
        cols,
        rows,
        owner,
        canceled: false,
    }));
    let writer = Arc::new(Mutex::new(writer));
    let session = Arc::new(TerminalSession {
        state: Arc::clone(&state),
        master: Mutex::new(pair.master),
        writer: Arc::clone(&writer),
        killer: Mutex::new(killer),
        shell: shell_label,
        created_at_ms: now_ms(),
    });
    let read_state = Arc::clone(&state);
    let read_sink = sink.clone();
    let reply_writer = Arc::clone(&writer);
    let _ = thread::Builder::new()
        .name("lumina-terminal-reader".to_string())
        .spawn(move || reader_loop(reader, read_state, read_sink, reply_writer));
    Ok((session, child))
}

fn reader_loop(
    mut reader: Box<dyn Read + Send>,
    state: Arc<Mutex<SessionState>>,
    sink: Option<TerminalSessionSink>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
) {
    let mut buf = [0u8; 8192];
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let bytes = buf[..n].to_vec();
                let (seq, id) = {
                    let mut guard = state.lock().unwrap_or_else(|p| p.into_inner());
                    let seq = guard.next_seq;
                    guard.next_seq += 1;
                    guard.buffered_bytes += bytes.len();
                    guard.chunks.push_back((seq, bytes.clone()));
                    while guard.buffered_bytes > MAX_SCROLLBACK_BYTES {
                        if let Some((_, old)) = guard.chunks.pop_front() {
                            guard.buffered_bytes = guard.buffered_bytes.saturating_sub(old.len());
                        } else {
                            break;
                        }
                    }
                    (seq, guard.id.clone())
                };
                if bytes.windows(4).any(|window| window == b"\x1b[6n") {
                    if let Ok(mut guard) = writer.lock() {
                        let _ = guard.write_all(b"\x1b[1;1R");
                        let _ = guard.flush();
                    }
                }
                if let Some(sink) = &sink {
                    sink(TerminalSessionEvent::Data {
                        session_id: id,
                        seq,
                        data: base64::engine::general_purpose::STANDARD.encode(bytes),
                    });
                }
            }
        }
    }
}

fn decode_terminal_input(data: &str) -> Result<Vec<u8>, CoreError> {
    if let Some(encoded) = data.strip_prefix("b64:") {
        return base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .map_err(|e| CoreError::new("terminalInput", format!("Invalid terminal input: {e}")));
    }
    Ok(data.as_bytes().to_vec())
}

fn resolve_shell(requested: Option<&str>) -> Result<(String, String), CoreError> {
    if let Some(shell) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        return Ok((shell.to_string(), shell_basename(shell)));
    }
    if cfg!(windows) {
        if let Ok(comspec) = std::env::var("ComSpec") {
            if PathBuf::from(&comspec).is_file() {
                return Ok((comspec.clone(), shell_basename(&comspec)));
            }
        }
        let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        let cmd = PathBuf::from(system_root).join("System32").join("cmd.exe");
        if cmd.is_file() {
            return Ok((cmd.to_string_lossy().into_owned(), "cmd".to_string()));
        }
        Ok(("cmd.exe".to_string(), "cmd".to_string()))
    } else {
        if let Ok(shell) = std::env::var("SHELL") {
            if !shell.trim().is_empty() {
                return Ok((shell.clone(), shell_basename(&shell)));
            }
        }
        Ok(("/bin/sh".to_string(), "sh".to_string()))
    }
}

fn shell_basename(shell: &str) -> String {
    PathBuf::from(shell)
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or(shell)
        .to_string()
}

fn shell_command_with_sentinel(shell: &str, command: &str, token: &str) -> String {
    let lower = shell.to_ascii_lowercase();
    if lower.contains("pwsh") || lower.contains("powershell") {
        format!("{command}; Write-Output \"{token} $LASTEXITCODE\"\r")
    } else if cfg!(windows) {
        format!("{command} & echo {token} %ERRORLEVEL%\r")
    } else {
        format!("{command}; printf '\\n{token} %s\\n' \"$?\"\r")
    }
}

fn find_sentinel(output: &str, token: &str) -> Option<i32> {
    let index = output.rfind(token)?;
    let rest = &output[index + token.len()..];
    let digits: String = rest
        .trim_start()
        .chars()
        .take_while(|ch| ch.is_ascii_digit() || *ch == '-')
        .collect();
    digits.parse::<i32>().ok()
}

fn strip_sentinel(output: &str, token: &str) -> String {
    let Some(index) = output.rfind(token) else {
        return output.to_string();
    };
    let line_start = output[..index]
        .rfind(['\r', '\n'])
        .map(|i| i + 1)
        .unwrap_or(index);
    let after = &output[index + token.len()..];
    let line_end = after
        .find(['\r', '\n'])
        .map(|i| index + token.len() + i)
        .unwrap_or(output.len());
    let mut result = String::new();
    result.push_str(&output[..line_start]);
    result.push_str(&output[line_end..]);
    result
}

fn normalize_terminal_text(text: &str) -> String {
    // Keep terminal text readable for Agent consumers while retaining normal
    // output. Full ANSI rendering remains the job of xterm.js in the UI.
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\u{1b}' {
            match chars.next() {
                Some('[') => {
                    for next in chars.by_ref() {
                        if next.is_ascii_alphabetic() || next == '~' {
                            break;
                        }
                    }
                }
                Some(']') => {
                    for next in chars.by_ref() {
                        if next == '\u{7}' {
                            break;
                        }
                    }
                }
                Some(_) => {}
                None => break,
            }
        } else if ch != '\r' {
            out.push(ch);
        }
    }
    out
}

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as f64)
        .unwrap_or(0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_echo_resize_and_kill_pty() {
        let manager = TerminalManager::new();
        let created = manager
            .create(
                Some(
                    std::env::current_dir()
                        .unwrap()
                        .to_string_lossy()
                        .into_owned(),
                ),
                None,
                100,
                24,
                TerminalOwner::User,
                None,
            )
            .unwrap();
        let id = created.session.id;
        assert!(created.session.running);
        manager.resize(&id, 120, 32).unwrap();
        let info = manager
            .list()
            .into_iter()
            .find(|item| item.id == id)
            .unwrap();
        assert_eq!((info.cols, info.rows), (120, 32));
        manager.write(&id, "echo lumina-terminal-ok\r").unwrap();
        let started = Instant::now();
        let mut output = String::new();
        while started.elapsed() < Duration::from_secs(5) {
            let read = manager.read(&id, None, None).unwrap();
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(read.data)
                .unwrap();
            output.push_str(&String::from_utf8_lossy(&bytes));
            if output.contains("lumina-terminal-ok") {
                break;
            }
            thread::sleep(Duration::from_millis(40));
        }
        assert!(
            output.contains("lumina-terminal-ok"),
            "output was: {output:?}"
        );
        manager.kill(&id).unwrap();
    }

    #[test]
    fn exec_returns_output_and_exit_code() {
        let manager = TerminalManager::new();
        let result = manager
            .exec(
                None,
                Some(
                    std::env::current_dir()
                        .unwrap()
                        .to_string_lossy()
                        .into_owned(),
                ),
                "echo lumina-agent-exec".to_string(),
                Some(5000),
                TerminalOwner::Agent,
            )
            .unwrap();
        assert!(
            !result.timed_out,
            "timed out; output was: {:?}",
            result.output
        );
        assert!(
            result.output.contains("lumina-agent-exec"),
            "output was: {:?}",
            result.output
        );
        assert_eq!(result.exit_code, Some(0), "output was: {:?}", result.output);
    }
}
