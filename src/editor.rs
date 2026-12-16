//! 编辑器状态：多标签的文档管理与文件读写。

use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use eframe::egui::Galley;

use crate::highlight::Language;

/// 单个文件最大打开大小（字节）。
const MAX_FILE_SIZE: u64 = 8 * 1024 * 1024;

static NEXT_DOC_ID: AtomicU64 = AtomicU64::new(1);

fn next_doc_id() -> u64 {
    NEXT_DOC_ID.fetch_add(1, Ordering::Relaxed)
}

/// 内容哈希：用于判断是否有未保存修改，以及作为高亮/排版缓存键。
pub fn hash_text(text: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    text.hash(&mut hasher);
    hasher.finish()
}

pub struct Document {
    /// 每个标签一个唯一 id，让 egui 记住各自的撤销栈、光标与滚动位置。
    pub id: u64,
    pub path: Option<PathBuf>,
    pub name: String,
    pub content: String,
    /// 上次打开/保存时的内容哈希。
    saved_hash: u64,
    pub language: Language,
    pub cursor_line: usize,
    pub cursor_col: usize,
    /// 高亮排版缓存：(内容哈希 + 字号 + 语言, Galley)
    pub galley_cache: Option<(u64, Arc<Galley>)>,
}

impl Document {
    fn new(path: Option<PathBuf>, name: String, content: String) -> Self {
        let language = match &path {
            Some(p) => Language::from_path(p),
            None => Language::Plain,
        };
        let saved_hash = hash_text(&content);
        Self {
            id: next_doc_id(),
            path,
            name,
            content,
            saved_hash,
            language,
            cursor_line: 1,
            cursor_col: 1,
            galley_cache: None,
        }
    }

    pub fn new_untitled() -> Self {
        Self::new(None, "未命名".to_string(), String::new())
    }

    pub fn is_dirty(&self) -> bool {
        hash_text(&self.content) != self.saved_hash
    }
}

#[derive(Default)]
pub struct EditorState {
    pub tabs: Vec<Document>,
    pub active: usize,
}

impl EditorState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn active_doc(&self) -> Option<&Document> {
        self.tabs.get(self.active)
    }

    pub fn active_doc_mut(&mut self) -> Option<&mut Document> {
        self.tabs.get_mut(self.active)
    }

    pub fn new_file(&mut self) {
        self.tabs.push(Document::new_untitled());
        self.active = self.tabs.len() - 1;
    }

    /// 打开一个文件；如果已经打开则切换过去。
    pub fn open_path(&mut self, path: &Path) -> Result<(), String> {
        let abs = normalize_path(path);
        if let Some(pos) = self
            .tabs
            .iter()
            .position(|d| d.path.as_deref() == Some(abs.as_path()))
        {
            self.active = pos;
            return Ok(());
        }
        let meta =
            fs::metadata(&abs).map_err(|e| format!("无法读取文件 {}: {e}", abs.display()))?;
        if meta.len() > MAX_FILE_SIZE {
            return Err(format!(
                "文件过大（{:.1} MB），超过 {} MB 上限，暂不支持打开",
                meta.len() as f64 / 1024.0 / 1024.0,
                MAX_FILE_SIZE / 1024 / 1024
            ));
        }
        let bytes = fs::read(&abs).map_err(|e| format!("读取文件失败: {e}"))?;
        if bytes.iter().take(4096).any(|&b| b == 0) {
            return Err("看起来是二进制文件，暂不支持打开".to_string());
        }
        let content = String::from_utf8_lossy(&bytes).into_owned();
        let name = file_name_of(&abs);
        self.tabs.push(Document::new(Some(abs), name, content));
        self.active = self.tabs.len() - 1;
        Ok(())
    }

    /// 保存当前标签；若文档还没有路径返回 `Ok(None)`，调用方应弹出「另存为」。
    pub fn save_active(&mut self) -> Result<Option<PathBuf>, String> {
        let Some(doc) = self.active_doc_mut() else {
            return Ok(None);
        };
        let Some(path) = doc.path.clone() else {
            return Ok(None);
        };
        fs::write(&path, doc.content.as_bytes()).map_err(|e| format!("保存失败: {e}"))?;
        doc.saved_hash = hash_text(&doc.content);
        Ok(Some(path))
    }

    pub fn save_active_as(&mut self, path: &Path) -> Result<(), String> {
        let abs = if path.is_absolute() {
            path.to_path_buf()
        } else {
            std::env::current_dir()
                .map(|d| d.join(path))
                .unwrap_or_else(|_| path.to_path_buf())
        };
        let Some(doc) = self.active_doc_mut() else {
            return Err("没有打开的文件".to_string());
        };
        fs::write(&abs, doc.content.as_bytes()).map_err(|e| format!("保存失败: {e}"))?;
        doc.path = Some(abs.clone());
        doc.name = file_name_of(&abs);
        doc.language = Language::from_path(&abs);
        doc.saved_hash = hash_text(&doc.content);
        doc.galley_cache = None;
        Ok(())
    }

    pub fn close_tab(&mut self, idx: usize) {
        if idx >= self.tabs.len() {
            return;
        }
        self.tabs.remove(idx);
        if self.tabs.is_empty() {
            self.active = 0;
        } else if self.active >= self.tabs.len() {
            self.active = self.tabs.len() - 1;
        } else if idx < self.active {
            self.active -= 1;
        }
    }

    pub fn close_all(&mut self) {
        self.tabs.clear();
        self.active = 0;
    }
}

pub fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

/// 尽量规范化路径（去掉 `..`、统一分隔符），失败时原样返回。
pub fn normalize_path(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// 从字符下标（egui 的 CCursor 使用字符偏移）计算从 1 开始的行号与列号。
pub fn line_col_of(text: &str, char_idx: usize) -> (usize, usize) {
    let mut line = 1usize;
    let mut col = 1usize;
    for (n, c) in text.chars().enumerate() {
        if n >= char_idx {
            break;
        }
        if c == '\n' {
            line += 1;
            col = 1;
        } else {
            col += 1;
        }
    }
    (line, col)
}
