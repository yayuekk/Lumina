//! 轻量级语法高亮：按语言做词法切分，生成 egui 的 `LayoutJob`。
//!
//! 不依赖任何第三方语法库，覆盖常见语言的注释、字符串、数字、关键字、
//! 类型名、函数名与宏名。

use std::path::Path;

use eframe::egui::text::{LayoutJob, TextFormat};
use eframe::egui::{Color32, FontId};

use crate::theme::Palette;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Language {
    Rust,
    Python,
    JavaScript,
    TypeScript,
    C,
    Cpp,
    CSharp,
    Go,
    Java,
    Json,
    Toml,
    Yaml,
    Markdown,
    Html,
    Css,
    Shell,
    Sql,
    Plain,
}

impl Language {
    pub fn from_path(path: &Path) -> Self {
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            match name {
                "Cargo.toml" | "pyproject.toml" | "Pipfile" => return Self::Toml,
                "Dockerfile" | "Makefile" | "makefile" | "CMakeLists.txt" => return Self::Shell,
                _ => {}
            }
            if name.starts_with(".env") || name.starts_with(".git") {
                return Self::Shell;
            }
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        match ext.as_str() {
            "rs" => Self::Rust,
            "py" | "pyw" | "pyi" => Self::Python,
            "js" | "jsx" | "mjs" | "cjs" => Self::JavaScript,
            "ts" | "tsx" | "mts" | "cts" => Self::TypeScript,
            "c" | "h" => Self::C,
            "cpp" | "cc" | "cxx" | "hpp" | "hh" | "hxx" | "inl" => Self::Cpp,
            "cs" => Self::CSharp,
            "go" => Self::Go,
            "java" => Self::Java,
            "json" | "jsonc" => Self::Json,
            "toml" => Self::Toml,
            "yaml" | "yml" => Self::Yaml,
            "md" | "markdown" => Self::Markdown,
            "html" | "htm" | "xml" | "svg" | "vue" => Self::Html,
            "css" | "scss" | "less" => Self::Css,
            "sh" | "bash" | "zsh" | "bat" | "cmd" | "ps1" => Self::Shell,
            "sql" => Self::Sql,
            _ => Self::Plain,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Rust => "Rust",
            Self::Python => "Python",
            Self::JavaScript => "JavaScript",
            Self::TypeScript => "TypeScript",
            Self::C => "C",
            Self::Cpp => "C++",
            Self::CSharp => "C#",
            Self::Go => "Go",
            Self::Java => "Java",
            Self::Json => "JSON",
            Self::Toml => "TOML",
            Self::Yaml => "YAML",
            Self::Markdown => "Markdown",
            Self::Html => "HTML",
            Self::Css => "CSS",
            Self::Shell => "Shell",
            Self::Sql => "SQL",
            Self::Plain => "纯文本",
        }
    }
}

struct LangConfig {
    line_comment: Option<&'static str>,
    block_comment: bool,
    template_strings: bool,
    /// 单引号只用于短字符字面量（Rust/C/Java 等），`'a` 是生命周期而不是字符串。
    short_char: bool,
    triple_quotes: bool,
    keywords: &'static [&'static str],
}

const RUST_KEYWORDS: &[&str] = &[
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "extern",
    "false", "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "pub",
    "ref", "return", "self", "Self", "static", "struct", "super", "trait", "true", "type",
    "unsafe", "use", "where", "while",
];

const PYTHON_KEYWORDS: &[&str] = &[
    "False", "None", "True", "and", "as", "assert", "async", "await", "break", "case", "class",
    "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global", "if",
    "import", "in", "is", "lambda", "match", "nonlocal", "not", "or", "pass", "raise", "return",
    "try", "while", "with", "yield",
];

const JS_KEYWORDS: &[&str] = &[
    "async",
    "await",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "debugger",
    "default",
    "delete",
    "do",
    "else",
    "export",
    "extends",
    "false",
    "finally",
    "for",
    "from",
    "function",
    "if",
    "import",
    "in",
    "instanceof",
    "let",
    "new",
    "null",
    "of",
    "return",
    "static",
    "super",
    "switch",
    "this",
    "throw",
    "true",
    "try",
    "typeof",
    "undefined",
    "var",
    "void",
    "while",
    "with",
    "yield",
];

const TS_KEYWORDS: &[&str] = &[
    "abstract",
    "as",
    "async",
    "await",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "declare",
    "default",
    "delete",
    "do",
    "else",
    "enum",
    "export",
    "extends",
    "false",
    "finally",
    "for",
    "from",
    "function",
    "if",
    "implements",
    "import",
    "in",
    "instanceof",
    "interface",
    "keyof",
    "let",
    "namespace",
    "new",
    "null",
    "of",
    "private",
    "protected",
    "public",
    "readonly",
    "return",
    "static",
    "super",
    "switch",
    "this",
    "throw",
    "true",
    "try",
    "type",
    "typeof",
    "undefined",
    "var",
    "void",
    "while",
    "yield",
];

const C_KEYWORDS: &[&str] = &[
    "auto",
    "bool",
    "break",
    "case",
    "char",
    "class",
    "const",
    "continue",
    "default",
    "delete",
    "do",
    "double",
    "else",
    "enum",
    "extern",
    "false",
    "float",
    "for",
    "goto",
    "if",
    "include",
    "define",
    "ifdef",
    "ifndef",
    "endif",
    "inline",
    "int",
    "long",
    "namespace",
    "new",
    "nullptr",
    "operator",
    "private",
    "protected",
    "public",
    "return",
    "short",
    "signed",
    "sizeof",
    "static",
    "struct",
    "switch",
    "template",
    "this",
    "true",
    "typedef",
    "typename",
    "union",
    "unsigned",
    "using",
    "virtual",
    "void",
    "volatile",
    "while",
];

const CSHARP_KEYWORDS: &[&str] = &[
    "abstract",
    "as",
    "async",
    "await",
    "base",
    "bool",
    "break",
    "case",
    "catch",
    "char",
    "class",
    "const",
    "continue",
    "decimal",
    "default",
    "do",
    "double",
    "else",
    "enum",
    "false",
    "finally",
    "float",
    "for",
    "foreach",
    "if",
    "in",
    "int",
    "interface",
    "internal",
    "is",
    "long",
    "namespace",
    "new",
    "null",
    "override",
    "private",
    "protected",
    "public",
    "readonly",
    "record",
    "return",
    "short",
    "static",
    "string",
    "struct",
    "switch",
    "this",
    "throw",
    "true",
    "try",
    "using",
    "var",
    "virtual",
    "void",
    "while",
    "yield",
];

const GO_KEYWORDS: &[&str] = &[
    "break",
    "case",
    "chan",
    "const",
    "continue",
    "default",
    "defer",
    "else",
    "false",
    "for",
    "func",
    "go",
    "goto",
    "if",
    "import",
    "interface",
    "map",
    "nil",
    "package",
    "range",
    "return",
    "select",
    "struct",
    "switch",
    "true",
    "type",
    "var",
];

const JAVA_KEYWORDS: &[&str] = &[
    "abstract",
    "boolean",
    "break",
    "byte",
    "case",
    "catch",
    "char",
    "class",
    "continue",
    "default",
    "do",
    "double",
    "else",
    "enum",
    "extends",
    "false",
    "final",
    "finally",
    "float",
    "for",
    "if",
    "implements",
    "import",
    "instanceof",
    "int",
    "interface",
    "long",
    "new",
    "null",
    "package",
    "private",
    "protected",
    "public",
    "return",
    "short",
    "static",
    "super",
    "switch",
    "synchronized",
    "this",
    "throw",
    "throws",
    "transient",
    "true",
    "try",
    "var",
    "void",
    "volatile",
    "while",
];

const LITERAL_KEYWORDS: &[&str] = &["true", "false", "null"];
const TOML_KEYWORDS: &[&str] = &["true", "false"];
const SHELL_KEYWORDS: &[&str] = &[
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "case", "esac",
    "function", "export", "local", "return", "exit", "echo", "set", "unset", "source",
];
const SQL_KEYWORDS: &[&str] = &[
    "select",
    "from",
    "where",
    "insert",
    "into",
    "values",
    "update",
    "set",
    "delete",
    "create",
    "table",
    "drop",
    "alter",
    "index",
    "view",
    "join",
    "left",
    "right",
    "inner",
    "outer",
    "on",
    "group",
    "by",
    "order",
    "having",
    "limit",
    "offset",
    "as",
    "and",
    "or",
    "not",
    "null",
    "is",
    "in",
    "like",
    "between",
    "distinct",
    "union",
    "all",
    "primary",
    "key",
    "foreign",
    "references",
    "default",
    "count",
    "sum",
    "avg",
    "min",
    "max",
];
const CSS_KEYWORDS: &[&str] = &["important", "media", "keyframes", "import", "font-face"];

impl LangConfig {
    fn for_lang(lang: Language) -> Self {
        let (line_comment, block_comment, template_strings, short_char, triple_quotes, keywords) =
            match lang {
                Language::Rust => (Some("//"), true, false, true, false, RUST_KEYWORDS),
                Language::Python => (Some("#"), false, false, false, true, PYTHON_KEYWORDS),
                Language::JavaScript => (Some("//"), true, true, false, false, JS_KEYWORDS),
                Language::TypeScript => (Some("//"), true, true, false, false, TS_KEYWORDS),
                Language::C | Language::Cpp => (Some("//"), true, false, true, false, C_KEYWORDS),
                Language::CSharp => (Some("//"), true, false, true, false, CSHARP_KEYWORDS),
                Language::Go => (Some("//"), true, true, true, false, GO_KEYWORDS),
                Language::Java => (Some("//"), true, false, true, false, JAVA_KEYWORDS),
                Language::Json => (None, false, false, false, false, LITERAL_KEYWORDS),
                Language::Toml => (Some("#"), false, false, false, false, TOML_KEYWORDS),
                Language::Yaml => (Some("#"), false, false, false, false, LITERAL_KEYWORDS),
                Language::Html => (None, true, false, false, false, &[][..]),
                Language::Css => (Some("//"), true, false, false, false, CSS_KEYWORDS),
                Language::Shell => (Some("#"), false, false, false, false, SHELL_KEYWORDS),
                Language::Sql => (Some("--"), true, false, true, false, SQL_KEYWORDS),
                Language::Markdown | Language::Plain => (None, false, false, false, false, &[][..]),
            };
        Self {
            line_comment,
            block_comment,
            template_strings,
            short_char,
            triple_quotes,
            keywords,
        }
    }
}

fn append(job: &mut LayoutJob, text: &str, color: Color32, font_id: &FontId) {
    job.append(
        text,
        0.0,
        TextFormat {
            font_id: font_id.clone(),
            color,
            ..Default::default()
        },
    );
}

/// 生成带语法高亮的 `LayoutJob`。结果可以被缓存，直到文本或颜色变化。
pub fn highlight(text: &str, lang: Language, font_id: FontId, p: &Palette) -> LayoutJob {
    let mut job = LayoutJob::default();
    job.wrap.max_width = f32::INFINITY;

    if lang == Language::Plain {
        append(&mut job, text, p.default_text, &font_id);
        return job;
    }
    if lang == Language::Markdown {
        highlight_markdown(&mut job, text, &font_id, p);
        return job;
    }

    let cfg = LangConfig::for_lang(lang);
    let len = text.len();
    let mut i = 0usize;
    let mut in_block_comment = false;

    while i < len {
        // 1. 块注释内部
        if in_block_comment {
            if let Some(end) = text[i..].find("*/") {
                let end_abs = i + end + 2;
                append(&mut job, &text[i..end_abs], p.comment, &font_id);
                i = end_abs;
                in_block_comment = false;
            } else {
                append(&mut job, &text[i..], p.comment, &font_id);
                break;
            }
            continue;
        }

        let ch = text[i..].chars().next().unwrap();

        // 2. 空白（包含换行）
        if ch.is_whitespace() {
            let mut j = i + ch.len_utf8();
            while j < len {
                let c = text[j..].chars().next().unwrap();
                if c.is_whitespace() {
                    j += c.len_utf8();
                } else {
                    break;
                }
            }
            append(&mut job, &text[i..j], p.default_text, &font_id);
            i = j;
            continue;
        }

        // 3. 行注释
        if let Some(marker) = cfg.line_comment {
            if text[i..].starts_with(marker) {
                let j = text[i..].find('\n').map(|k| i + k).unwrap_or(len);
                append(&mut job, &text[i..j], p.comment, &font_id);
                i = j;
                continue;
            }
        }

        // 4. 块注释开始
        if cfg.block_comment && text[i..].starts_with("/*") {
            in_block_comment = true;
            append(&mut job, "/*", p.comment, &font_id);
            i += 2;
            continue;
        }

        // 5. 字符串 / 字符字面量
        if cfg.triple_quotes && (text[i..].starts_with("\"\"\"") || text[i..].starts_with("'''")) {
            let triple = &text[i..i + 3];
            let body_start = i + 3;
            if let Some(off) = text[body_start..].find(triple) {
                let end_abs = body_start + off + 3;
                append(&mut job, &text[i..end_abs], p.string, &font_id);
                i = end_abs;
            } else {
                append(&mut job, &text[i..], p.string, &font_id);
                break;
            }
            continue;
        }

        if ch == '"' || ch == '\'' || (ch == '`' && cfg.template_strings) {
            let quote = ch;
            let is_short_char = quote == '\'' && cfg.short_char;
            let max_len = if is_short_char { 16 } else { usize::MAX };
            let mut j = i + quote.len_utf8();
            let mut end: Option<usize> = None;
            while j < len && j - i <= max_len {
                let c = text[j..].chars().next().unwrap();
                if c == '\\' {
                    j += c.len_utf8();
                    if j < len {
                        let n = text[j..].chars().next().unwrap();
                        j += n.len_utf8();
                    }
                    continue;
                }
                j += c.len_utf8();
                if c == quote {
                    end = Some(j);
                    break;
                }
                if c == '\n' && quote != '`' && !cfg.triple_quotes {
                    break;
                }
            }
            if let Some(end_abs) = end {
                append(&mut job, &text[i..end_abs], p.string, &font_id);
                i = end_abs;
            } else if is_short_char {
                // 没闭合：例如 Rust 的生命周期 `'a`
                append(&mut job, &text[i..i + 1], p.default_text, &font_id);
                i += 1;
            } else {
                // 未闭合的普通字符串：染到行尾
                append(&mut job, &text[i..j], p.string, &font_id);
                i = j;
            }
            continue;
        }

        // 6. 数字
        if ch.is_ascii_digit() {
            let mut j = i + ch.len_utf8();
            while j < len {
                let c = text[j..].chars().next().unwrap();
                if c.is_ascii_alphanumeric() || c == '_' {
                    j += c.len_utf8();
                } else if c == '.'
                    && text[j + 1..]
                        .chars()
                        .next()
                        .map(|n| n.is_ascii_digit())
                        .unwrap_or(false)
                {
                    j += 1;
                } else {
                    break;
                }
            }
            append(&mut job, &text[i..j], p.number, &font_id);
            i = j;
            continue;
        }

        // 7. 标识符 / 关键字
        if ch.is_alphabetic() || ch == '_' || ch == '$' {
            let mut j = i + ch.len_utf8();
            while j < len {
                let c = text[j..].chars().next().unwrap();
                if c.is_alphanumeric() || c == '_' || c == '$' {
                    j += c.len_utf8();
                } else {
                    break;
                }
            }
            let word = &text[i..j];
            let next = text[j..].chars().next();
            let color = if cfg.keywords.contains(&word) {
                p.keyword
            } else if lang == Language::Rust && next == Some('!') {
                p.macro_name
            } else if next == Some('(') {
                p.function
            } else if ch.is_uppercase() {
                p.type_name
            } else {
                p.default_text
            };
            append(&mut job, word, color, &font_id);
            i = j;
            continue;
        }

        // 8. 其它符号
        let next_i = i + ch.len_utf8();
        append(&mut job, &text[i..next_i], p.default_text, &font_id);
        i = next_i;
    }

    job
}

fn highlight_markdown(job: &mut LayoutJob, text: &str, font_id: &FontId, p: &Palette) {
    let mut in_code_block = false;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim_start();
        let color = if trimmed.starts_with("```") {
            in_code_block = !in_code_block;
            p.comment
        } else if in_code_block {
            p.string
        } else if trimmed.starts_with('#') {
            p.keyword
        } else if trimmed.starts_with("- ")
            || trimmed.starts_with("* ")
            || trimmed.starts_with("+ ")
            || trimmed.starts_with("> ")
        {
            p.type_name
        } else {
            p.default_text
        };
        append(job, line, color, font_id);
    }
}
