//! 左侧「资源管理器」文件树（按需懒加载目录）。

use std::fs;
use std::path::{Path, PathBuf};

use eframe::egui::{self, Ui};

use crate::theme;

pub struct TreeNode {
    pub path: PathBuf,
    pub name: String,
    pub is_dir: bool,
    pub expanded: bool,
    pub loaded: bool,
    pub children: Vec<TreeNode>,
}

impl TreeNode {
    fn new(path: PathBuf, name: String, is_dir: bool) -> Self {
        Self {
            path,
            name,
            is_dir,
            expanded: false,
            loaded: false,
            children: Vec::new(),
        }
    }

    /// 读取目录下的一级子节点，跳过隐藏文件和常见的构建/依赖目录。
    pub fn load_dir(path: &Path) -> Vec<TreeNode> {
        let Ok(rd) = fs::read_dir(path) else {
            return Vec::new();
        };
        let mut entries: Vec<TreeNode> = rd
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') {
                    return None;
                }
                if matches!(
                    name.as_str(),
                    "target" | "node_modules" | "__pycache__" | "dist" | "build"
                ) {
                    return None;
                }
                let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
                Some(TreeNode::new(e.path(), name, is_dir))
            })
            .collect();
        entries.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        entries
    }
}

/// 渲染文件树，返回被点击（需要打开）的文件路径。
pub fn show_tree(ui: &mut Ui, nodes: &mut [TreeNode], selected: Option<&Path>) -> Option<PathBuf> {
    let mut opened = None;
    for node in nodes.iter_mut() {
        if node.is_dir {
            let arrow = if node.expanded { "▾" } else { "▸" };
            let icon = if node.expanded { "📂" } else { "📁" };
            let label = format!("{arrow} {icon} {}", node.name);
            let resp = ui.selectable_label(false, egui::RichText::new(label).color(theme::TEXT));
            if resp.clicked() {
                node.expanded = !node.expanded;
                if node.expanded && !node.loaded {
                    node.children = TreeNode::load_dir(&node.path);
                    node.loaded = true;
                }
            }
            if node.expanded {
                ui.indent(&node.path, |ui| {
                    if let Some(p) = show_tree(ui, &mut node.children, selected) {
                        opened = Some(p);
                    }
                });
            }
        } else {
            let is_selected = selected.map(|p| p == node.path.as_path()).unwrap_or(false);
            let resp = ui.selectable_label(is_selected, format!("📄 {}", node.name));
            if resp.clicked() {
                opened = Some(node.path.clone());
            }
        }
    }
    opened
}
