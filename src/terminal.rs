//! 内置终端面板：在后台线程执行 shell 命令，并实时把输出传回界面。

use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::thread;
use std::time::Duration;

use eframe::egui;

enum TermMsg {
    Line(String),
    Done(Option<i32>),
}

pub struct TerminalState {
    pub command: String,
    pub output: String,
    pub running: bool,
    rx: Option<Receiver<TermMsg>>,
    pub history: Vec<String>,
    history_pos: Option<usize>,
    /// 启动前写入的草稿（切换历史时恢复）。
    history_draft: String,
}

impl Default for TerminalState {
    fn default() -> Self {
        Self {
            command: String::new(),
            output: String::new(),
            running: false,
            rx: None,
            history: Vec::new(),
            history_pos: None,
            history_draft: String::new(),
        }
    }
}

impl TerminalState {
    pub fn push_line(&mut self, line: &str) {
        self.output.push_str(line);
        self.output.push('\n');
    }

    pub fn clear(&mut self) {
        self.output.clear();
    }

    /// 在后台执行命令，输出通过 channel 异步回传。
    pub fn run(&mut self, cwd: Option<&Path>, cmd: &str) {
        if self.running {
            self.push_line("[提示] 已有命令正在运行，请等待其完成。");
            return;
        }
        let cmd = cmd.trim();
        if cmd.is_empty() {
            return;
        }
        self.push_line(&format!("❯ {cmd}"));

        let mut command = shell_command(cmd);
        if let Some(dir) = cwd {
            command.current_dir(dir);
        }
        command
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .stdin(Stdio::null());

        hide_console_window(&mut command);

        match command.spawn() {
            Ok(mut child) => {
                let (tx, rx) = mpsc::channel::<TermMsg>();

                let stdout = child.stdout.take();
                let stderr = child.stderr.take();

                let tx_out = tx.clone();
                thread::spawn(move || {
                    if let Some(out) = stdout {
                        let mut reader = BufReader::new(out);
                        let mut buf = Vec::new();
                        loop {
                            buf.clear();
                            match reader.read_until(b'\n', &mut buf) {
                                Ok(0) | Err(_) => break,
                                Ok(_) => {
                                    let line = decode_line(&buf);
                                    if tx_out.send(TermMsg::Line(line)).is_err() {
                                        break;
                                    }
                                }
                            }
                        }
                    }
                });

                let tx_err = tx.clone();
                thread::spawn(move || {
                    if let Some(err) = stderr {
                        let mut reader = BufReader::new(err);
                        let mut buf = Vec::new();
                        loop {
                            buf.clear();
                            match reader.read_until(b'\n', &mut buf) {
                                Ok(0) | Err(_) => break,
                                Ok(_) => {
                                    let line = decode_line(&buf);
                                    if tx_err.send(TermMsg::Line(line)).is_err() {
                                        break;
                                    }
                                }
                            }
                        }
                    }
                });

                thread::spawn(move || {
                    let code = child.wait().ok().and_then(|s| s.code());
                    let _ = tx.send(TermMsg::Done(code));
                });

                self.rx = Some(rx);
                self.running = true;
            }
            Err(e) => {
                self.push_line(&format!("[错误] 启动命令失败: {e}"));
            }
        }
    }

    /// 每帧调用：读取后台命令的输出。
    pub fn poll(&mut self, ctx: &egui::Context) {
        let Some(rx) = &self.rx else {
            return;
        };
        loop {
            match rx.try_recv() {
                Ok(TermMsg::Line(line)) => {
                    self.output.push_str(&line);
                    self.output.push('\n');
                }
                Ok(TermMsg::Done(code)) => {
                    match code {
                        Some(0) => self.push_line(""),
                        Some(c) => self.push_line(&format!("[进程已退出，退出码 {c}]")),
                        None => self.push_line("[进程已结束]"),
                    }
                    self.rx = None;
                    self.running = false;
                    break;
                }
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => {
                    self.rx = None;
                    self.running = false;
                    break;
                }
            }
        }
        if self.running {
            // 命令运行期间持续刷新界面。
            ctx.request_repaint_after(Duration::from_millis(60));
        }
    }

    /// 记录一条已执行的命令到历史。
    pub fn push_history(&mut self, cmd: &str) {
        self.history.push(cmd.to_string());
        self.history_pos = None;
        self.history_draft.clear();
    }

    pub fn history_prev(&mut self) {
        if self.history.is_empty() {
            return;
        }
        let next = match self.history_pos {
            None => {
                self.history_draft = self.command.clone();
                self.history.len() - 1
            }
            Some(0) => 0,
            Some(i) => i - 1,
        };
        self.history_pos = Some(next);
        self.command = self.history[next].clone();
    }

    pub fn history_next(&mut self) {
        let Some(pos) = self.history_pos else {
            return;
        };
        if pos + 1 >= self.history.len() {
            self.history_pos = None;
            self.command = std::mem::take(&mut self.history_draft);
        } else {
            self.history_pos = Some(pos + 1);
            self.command = self.history[pos + 1].clone();
        }
    }
}

#[cfg(target_os = "windows")]
fn hide_console_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
fn hide_console_window(_command: &mut Command) {}

fn shell_command(cmd: &str) -> Command {
    // 强制控制台使用 UTF-8 代码页，避免中文输出乱码。
    let mut c = Command::new("cmd");
    c.arg("/C").arg(format!("chcp 65001>nul & {cmd}"));
    c
}

#[cfg(not(target_os = "windows"))]
fn shell_command(cmd: &str) -> Command {
    let mut c = Command::new("sh");
    c.arg("-c").arg(cmd);
    c
}

fn decode_line(buf: &[u8]) -> String {
    let text = String::from_utf8_lossy(buf);
    text.trim_end_matches(['\r', '\n']).to_string()
}
