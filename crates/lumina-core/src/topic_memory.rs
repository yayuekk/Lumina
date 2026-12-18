use std::cmp::Ordering;
use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::time::{SystemTime, UNIX_EPOCH};

use lumina_protocol::{AgentItem, OrchestrateMemory, OrchestrateTopic};

static MEMORY_SEQ: AtomicU64 = AtomicU64::new(1);

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as f64)
        .unwrap_or(0.0)
}

pub fn next_memory_id() -> String {
    format!(
        "mem-{}-{}",
        now_ms() as u64,
        MEMORY_SEQ.fetch_add(1, AtomicOrdering::Relaxed)
    )
}

pub fn normalize_for_hash(text: &str) -> String {
    text.chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(|ch| ch.to_lowercase())
        .collect()
}

pub fn content_hash(text: &str) -> String {
    let normalized = normalize_for_hash(text);
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in normalized.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MemoryCandidate {
    pub content: String,
    pub kind: String,
    pub importance: i32,
}

fn contains_any(text: &str, needles: &[&str]) -> bool {
    let lower = text.to_lowercase();
    needles
        .iter()
        .any(|needle| lower.contains(&needle.to_lowercase()))
}

fn strip_markdown_prefix(raw: &str) -> String {
    let mut line = raw.trim().to_string();
    loop {
        let next = if let Some(rest) = line.strip_prefix("- ") {
            Some(rest.to_string())
        } else if let Some(rest) = line.strip_prefix("* ") {
            Some(rest.to_string())
        } else if let Some(rest) = line.strip_prefix("• ") {
            Some(rest.to_string())
        } else if let Some(rest) = line.strip_prefix("> ") {
            Some(rest.to_string())
        } else if let Some(rest) = line.strip_prefix("### ") {
            Some(rest.to_string())
        } else if let Some(rest) = line.strip_prefix("## ") {
            Some(rest.to_string())
        } else if let Some(rest) = line.strip_prefix("# ") {
            Some(rest.to_string())
        } else {
            let trimmed = line.trim_start();
            let mut chars = trimmed.chars();
            let mut digits = String::new();
            while let Some(ch) = chars.clone().next() {
                if ch.is_ascii_digit() {
                    digits.push(ch);
                    chars.next();
                } else {
                    break;
                }
            }
            if !digits.is_empty() {
                let rest = chars.as_str();
                if let Some(rest) = rest
                    .strip_prefix(". ")
                    .or_else(|| rest.strip_prefix(") "))
                    .or_else(|| rest.strip_prefix("、"))
                {
                    Some(rest.to_string())
                } else {
                    None
                }
            } else {
                None
            }
        };
        match next {
            Some(value) if !value.trim().is_empty() => line = value.trim().to_string(),
            _ => break,
        }
    }
    line.replace("**", "")
        .replace("__", "")
        .replace('`', "")
        .trim()
        .trim_matches(|ch| {
            ch == '"' || ch == '\'' || ch == '“' || ch == '”' || ch == '‘' || ch == '’'
        })
        .trim()
        .to_string()
}

fn split_sentences(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let chars: Vec<char> = line.chars().collect();
    for (index, ch) in chars.iter().copied().enumerate() {
        current.push(ch);
        let is_end = matches!(ch, '。' | '！' | '？' | '!' | '?');
        let english_period = ch == '.'
            && chars
                .get(index + 1)
                .map(|next| next.is_whitespace() || next.is_uppercase())
                .unwrap_or(true);
        if is_end || english_period {
            let cleaned = strip_markdown_prefix(&current);
            if !cleaned.is_empty() {
                out.push(cleaned);
            }
            current.clear();
        }
    }
    let tail = strip_markdown_prefix(&current);
    if !tail.is_empty() {
        out.push(tail);
    }
    out
}

fn is_acknowledgement(text: &str) -> bool {
    let compact: String = text
        .chars()
        .filter(|ch| !ch.is_whitespace() && !matches!(ch, '。' | '.' | '!' | '！' | ',' | '，'))
        .collect::<String>()
        .to_lowercase();
    matches!(
        compact.as_str(),
        "好" | "好的"
            | "好呀"
            | "可以"
            | "明白"
            | "收到"
            | "谢谢"
            | "感谢"
            | "嗯"
            | "嗯嗯"
            | "是的"
            | "对的"
            | "ok"
            | "okay"
            | "thanks"
            | "thankyou"
            | "gotit"
            | "sure"
            | "yes"
            | "no"
    )
}

fn is_transient(text: &str) -> bool {
    contains_any(
        text,
        &[
            "我将",
            "我会",
            "接下来我",
            "现在开始",
            "正在处理",
            "稍后",
            "让我先",
            "让我来",
            "先检查",
            "I'll",
            "I will",
            "let me",
            "currently",
            "working on",
            "starting now",
            "one moment",
        ],
    )
}

fn is_code_like(text: &str) -> bool {
    if text.contains("=>")
        || text.contains("```")
        || text.contains("SELECT ")
        || text.contains("INSERT ")
    {
        return true;
    }
    let has_brace_pair = text.contains('{') && text.contains('}');
    has_brace_pair
        || text.starts_with("const ")
        || text.starts_with("let ")
        || text.starts_with("function ")
}

fn is_question(text: &str) -> bool {
    text.ends_with('?')
        || text.ends_with('？')
        || contains_any(
            text,
            &[
                "什么",
                "怎么",
                "如何",
                "为什么",
                "是否",
                "哪些",
                "哪个",
                "吗？",
                "吗?",
            ],
        )
}

fn is_open_question(text: &str) -> bool {
    contains_any(
        text,
        &[
            "待定",
            "待确认",
            "待决定",
            "不确定",
            "尚未决定",
            "待讨论",
            "TODO",
            "open question",
            "to be decided",
            "TBD",
        ],
    )
}

fn classify(text: &str) -> Option<MemoryCandidate> {
    let line = text.trim();
    if line.is_empty() {
        return None;
    }
    let open = is_open_question(line);
    let decision = contains_any(
        line,
        &[
            "决定",
            "决议",
            "敲定",
            "定为",
            "采用",
            "选定",
            "最终方案",
            "结论是",
            "结论：",
            "结论:",
            "就这么定",
            "方案是",
            "方案为",
            "统一使用",
            "统一采用",
            "decided",
            "decision is",
            "we will use",
            "we'll use",
            "chosen",
            "go with",
        ],
    );
    let preference = contains_any(
        line,
        &[
            "偏好",
            "喜欢用",
            "不喜欢",
            "不要用",
            "别再",
            "必须",
            "默认用",
            "默认是",
            "习惯",
            "优先考虑",
            "prefer",
            "always use",
            "never use",
            "default to",
            "instead of",
        ],
    );
    let summary = line.starts_with("总结")
        || line.starts_with("小结")
        || line.starts_with("摘要")
        || line.to_lowercase().starts_with("summary");
    let fact = contains_any(
        line,
        &[
            "支持",
            "包含",
            "拥有",
            "绑定",
            "共享",
            "位于",
            "定义",
            "架构",
            "模式",
            "功能",
            "流程",
            "目标",
            "持久化",
            "自动",
            "负责",
            "对应",
            "基于",
            "依赖",
            "存储",
            "检索",
            "注入",
            "uses",
            "supports",
            "requires",
            "means",
            "consists",
            "located",
            "target",
            "goal",
            "stores",
            "retrieves",
            "injects",
            "enables",
        ],
    );

    if open && !decision {
        return Some(MemoryCandidate {
            content: line.to_string(),
            kind: "openQuestion".to_string(),
            importance: 3,
        });
    }
    if decision {
        let strong = contains_any(
            line,
            &["决定", "decided", "decision is", "统一使用", "统一采用"],
        );
        return Some(MemoryCandidate {
            content: line.to_string(),
            kind: "decision".to_string(),
            importance: if strong { 5 } else { 4 },
        });
    }
    if preference {
        return Some(MemoryCandidate {
            content: line.to_string(),
            kind: "preference".to_string(),
            importance: 4,
        });
    }
    if summary {
        return Some(MemoryCandidate {
            content: line.to_string(),
            kind: "summary".to_string(),
            importance: 4,
        });
    }
    if fact && !is_transient(line) {
        return Some(MemoryCandidate {
            content: line.to_string(),
            kind: "fact".to_string(),
            importance: 3,
        });
    }
    None
}

fn strip_code_blocks(text: &str) -> String {
    let mut out = String::new();
    let mut in_code = false;
    for line in text.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") {
            in_code = !in_code;
            out.push('\n');
            continue;
        }
        if in_code || trimmed.starts_with("<!--") {
            continue;
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}

pub fn extract_memories(text: &str) -> Vec<MemoryCandidate> {
    let source = strip_code_blocks(text);
    let mut results = Vec::new();
    let mut seen = HashSet::new();
    for line in source.lines() {
        let cleaned_line = strip_markdown_prefix(line);
        if cleaned_line.is_empty() {
            continue;
        }
        for sentence in split_sentences(&cleaned_line) {
            let mut candidate = strip_markdown_prefix(&sentence);
            let char_len = candidate.chars().count();
            if char_len < 8 || char_len > 220 {
                continue;
            }
            if candidate.contains("[Orca Shared Memory]")
                || candidate.contains("我读取到了当前话题可用的共享记忆")
                || candidate.contains("当前话题还没有可用的共享记忆")
                || (candidate.starts_with("话题「") && candidate.contains("」摘要："))
                || candidate.starts_with("汇入自子话题")
                || (candidate.starts_with('[') && candidate.contains(" · "))
            {
                continue;
            }
            if is_acknowledgement(&candidate)
                || is_code_like(&candidate)
                || is_transient(&candidate)
            {
                continue;
            }
            if is_question(&candidate) && !is_open_question(&candidate) {
                continue;
            }
            let Some(classified) = classify(&candidate) else {
                continue;
            };
            candidate = classified.content.trim().to_string();
            let norm = normalize_for_hash(&candidate);
            if norm.is_empty() || !seen.insert(norm) {
                continue;
            }
            results.push(MemoryCandidate {
                content: candidate,
                kind: classified.kind,
                importance: classified.importance,
            });
            if results.len() >= 8 {
                return results;
            }
        }
    }
    results
}

pub fn manual_memory_candidate(text: &str) -> Option<MemoryCandidate> {
    let cleaned = strip_code_blocks(text)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let cleaned = truncate_chars(&cleaned, 320);
    if cleaned.is_empty() {
        return None;
    }
    Some(classify(&cleaned).unwrap_or(MemoryCandidate {
        content: cleaned,
        kind: "note".to_string(),
        importance: 4,
    }))
}

pub fn truncate_chars(text: &str, max: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= max {
        return text.to_string();
    }
    let mut out: String = chars.into_iter().take(max.saturating_sub(1)).collect();
    out.push('…');
    out
}

fn clean_one_line(text: &str, max: usize) -> String {
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_chars(&compact, max)
}

fn find_similar_memory(
    memories: &[OrchestrateMemory],
    normalized: &str,
    root_id: Option<&str>,
) -> Option<usize> {
    if normalized.is_empty() {
        return None;
    }
    for (index, memory) in memories.iter().enumerate() {
        if memory.scope != "global" && root_id.is_some() && memory.root_id.as_deref() != root_id {
            continue;
        }
        let other = normalize_for_hash(&memory.content);
        if other.is_empty() {
            continue;
        }
        if other == normalized {
            return Some(index);
        }
        let shorter = if other.chars().count() <= normalized.chars().count() {
            other.as_str()
        } else {
            normalized
        };
        let longer = if other.chars().count() > normalized.chars().count() {
            other.as_str()
        } else {
            normalized
        };
        let shorter_len = shorter.chars().count();
        let longer_len = longer.chars().count();
        if shorter_len >= 10
            && longer.contains(shorter)
            && (shorter_len as f64 / longer_len as f64) >= 0.72
        {
            return Some(index);
        }
    }
    None
}

pub fn capture_memories(
    memories: &mut Vec<OrchestrateMemory>,
    topic: &OrchestrateTopic,
    text: &str,
    _role: &str,
) -> Vec<OrchestrateMemory> {
    let mut created = Vec::new();
    for candidate in extract_memories(text) {
        let hash = content_hash(&candidate.content);
        if memories.iter().any(|memory| memory.content_hash == hash) {
            continue;
        }
        let normalized = normalize_for_hash(&candidate.content);
        if find_similar_memory(memories, &normalized, Some(&topic.root_id)).is_some() {
            continue;
        }
        let global = contains_any(
            &candidate.content,
            &["全局", "所有话题", "global memory", "across all topics"],
        );
        let scope = if global { "global" } else { "branch" };
        let now = now_ms();
        let memory = OrchestrateMemory {
            id: next_memory_id(),
            source_key: None,
            content: candidate.content.clone(),
            content_hash: hash,
            kind: candidate.kind.clone(),
            scope: scope.to_string(),
            topic_id: if global { None } else { Some(topic.id.clone()) },
            root_id: if global {
                None
            } else {
                Some(topic.root_id.clone())
            },
            source_topic_title: Some(topic.title.clone()),
            importance: candidate.importance,
            pinned: false,
            tags: vec![candidate.kind],
            use_count: 0,
            created_at: now,
            updated_at: now,
            last_used_at: None,
        };
        memories.push(memory.clone());
        created.push(memory);
    }
    created
}

pub fn build_topic_digest(topic: &OrchestrateTopic) -> Option<String> {
    let first_user = topic
        .transcript
        .iter()
        .find(|item| {
            item.kind == "userMessage"
                && item.thread_id != "orca-system"
                && !item.text.trim().is_empty()
        })
        .map(|item| clean_one_line(&item.text, 140));
    let last_assistant = topic
        .transcript
        .iter()
        .rev()
        .find(|item| {
            item.kind == "assistantMessage"
                && item.thread_id != "orca-system"
                && !item.text.trim().is_empty()
        })
        .map(|item| clean_one_line(&item.text, 170));
    if first_user.is_none() && last_assistant.is_none() {
        return None;
    }
    let a = first_user.unwrap_or_else(|| "（无用户消息）".to_string());
    let b = last_assistant.unwrap_or_else(|| "（暂无助手回复）".to_string());
    Some(truncate_chars(
        &format!("话题「{}」摘要：{} → {}", topic.title, a, b),
        340,
    ))
}

pub fn upsert_topic_summary(
    memories: &mut Vec<OrchestrateMemory>,
    topic: &OrchestrateTopic,
) -> Option<OrchestrateMemory> {
    let content = build_topic_digest(topic)?;
    let source_key = format!("topic-summary:{}", topic.id);
    let hash = content_hash(&format!("summary:{}:{}", topic.id, content));
    let now = now_ms();
    if let Some(existing) = memories
        .iter_mut()
        .find(|memory| memory.source_key.as_deref() == Some(source_key.as_str()))
    {
        if existing.content == content {
            return Some(existing.clone());
        }
        existing.content = content;
        existing.content_hash = hash;
        existing.kind = "summary".to_string();
        existing.scope = "topic".to_string();
        existing.topic_id = Some(topic.id.clone());
        existing.root_id = Some(topic.root_id.clone());
        existing.source_topic_title = Some(topic.title.clone());
        existing.importance = 4;
        existing.pinned = true;
        existing.tags = vec!["摘要".to_string(), topic.title.clone()];
        existing.updated_at = now;
        return Some(existing.clone());
    }
    let memory = OrchestrateMemory {
        id: next_memory_id(),
        source_key: Some(source_key),
        content,
        content_hash: hash,
        kind: "summary".to_string(),
        scope: "topic".to_string(),
        topic_id: Some(topic.id.clone()),
        root_id: Some(topic.root_id.clone()),
        source_topic_title: Some(topic.title.clone()),
        importance: 4,
        pinned: true,
        tags: vec!["摘要".to_string(), topic.title.clone()],
        use_count: 0,
        created_at: now,
        updated_at: now,
        last_used_at: None,
    };
    memories.push(memory.clone());
    Some(memory)
}

pub fn topic_path<'a>(topics: &'a [OrchestrateTopic], topic_id: &str) -> Vec<&'a OrchestrateTopic> {
    let mut path = Vec::new();
    let mut seen = HashSet::new();
    let mut current = topics.iter().find(|topic| topic.id == topic_id);
    while let Some(topic) = current {
        if !seen.insert(topic.id.clone()) {
            break;
        }
        path.push(topic);
        current = topic
            .parent_id
            .as_deref()
            .and_then(|parent_id| topics.iter().find(|item| item.id == parent_id));
    }
    path.reverse();
    path
}

fn same_worktree_path(left: &str, right: &str) -> bool {
    let normalize = |value: &str| {
        value
            .trim()
            .replace('\\', "/")
            .trim_end_matches('/')
            .to_lowercase()
    };
    let left = normalize(left);
    let right = normalize(right);
    !left.is_empty() && left == right
}
fn visible_memories(
    memories: &[OrchestrateMemory],
    topics: &[OrchestrateTopic],
    topic: &OrchestrateTopic,
) -> Vec<(usize, &'static str)> {
    let path_ids: HashSet<String> = topic_path(topics, &topic.id)
        .into_iter()
        .map(|item| item.id.clone())
        .collect();
    let sibling_ids: HashSet<String> = if topic.parent_id.is_some() {
        topics
            .iter()
            .filter(|item| item.parent_id == topic.parent_id && item.id != topic.id)
            .map(|item| item.id.clone())
            .collect()
    } else {
        HashSet::new()
    };
    let mut visible = Vec::new();
    for (index, memory) in memories.iter().enumerate() {
        if memory.scope == "global" {
            visible.push((index, "global"));
            continue;
        }
        let memory_same_worktree = memory
            .topic_id
            .as_deref()
            .and_then(|memory_topic_id| {
                topics
                    .iter()
                    .find(|item| item.id == memory_topic_id)
                    .map(|item| same_worktree_path(&item.project_root, &topic.project_root))
            })
            .unwrap_or(false);
        if memory.scope == "branch"
            && (memory.root_id.as_deref() == Some(topic.root_id.as_str()) || memory_same_worktree)
        {
            let visibility = if memory.topic_id.as_deref() == Some(topic.id.as_str()) {
                "current"
            } else {
                "branch"
            };
            visible.push((index, visibility));
            continue;
        }
        if memory.scope == "topic" {
            if let Some(memory_topic) = memory.topic_id.as_deref() {
                if path_ids.contains(memory_topic) {
                    visible.push((
                        index,
                        if memory_topic == topic.id {
                            "current"
                        } else {
                            "ancestor"
                        },
                    ));
                    continue;
                }
                if memory.kind == "summary"
                    && (sibling_ids.contains(memory_topic) || memory_same_worktree)
                {
                    visible.push((index, "sibling"));
                }
            }
        }
    }
    visible
}

fn is_cjk(ch: char) -> bool {
    matches!(ch as u32, 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF)
}

pub fn query_terms(query: &str) -> Vec<String> {
    let mut terms = Vec::new();
    let mut seen = HashSet::new();
    let mut run = String::new();
    let flush = |run: &mut String, terms: &mut Vec<String>, seen: &mut HashSet<String>| {
        if run.is_empty() {
            return;
        }
        let chars: Vec<char> = run.chars().collect();
        let ascii = chars.iter().all(|ch| ch.is_ascii_alphanumeric());
        if ascii {
            if chars.len() >= 3 {
                let word: String = chars.iter().collect::<String>().to_lowercase();
                if seen.insert(word.clone()) {
                    terms.push(word);
                }
            }
        } else {
            for size in [2usize, 3usize] {
                if chars.len() < size {
                    continue;
                }
                for window in chars.windows(size) {
                    let term: String = window.iter().collect::<String>().to_lowercase();
                    if seen.insert(term.clone()) {
                        terms.push(term);
                    }
                    if terms.len() >= 40 {
                        break;
                    }
                }
                if terms.len() >= 40 {
                    break;
                }
            }
        }
        run.clear();
    };
    for ch in query.to_lowercase().chars() {
        if ch.is_alphanumeric() || is_cjk(ch) {
            run.push(ch);
        } else {
            flush(&mut run, &mut terms, &mut seen);
            if terms.len() >= 40 {
                break;
            }
        }
    }
    if terms.len() < 40 {
        flush(&mut run, &mut terms, &mut seen);
    }
    terms
}

pub fn format_memory_line(memory: &OrchestrateMemory) -> String {
    let kind_label = match memory.kind.as_str() {
        "decision" => "决策",
        "preference" => "偏好",
        "fact" => "事实",
        "summary" => "摘要",
        "openQuestion" | "open_question" => "待确认",
        "note" => "笔记",
        other => other,
    };
    let source = if memory.scope == "global" {
        "全局".to_string()
    } else if memory.scope == "branch" {
        memory
            .source_topic_title
            .as_deref()
            .map(|title| format!("分支「{title}」"))
            .unwrap_or_else(|| "分支共享".to_string())
    } else {
        memory
            .source_topic_title
            .as_deref()
            .map(|title| format!("话题「{title}」"))
            .unwrap_or_else(|| "话题".to_string())
    };
    let pinned = if memory.pinned { " · 固定" } else { "" };
    format!("[{kind_label} · {source}{pinned}] {}", memory.content)
}

fn recency_score(updated_at: f64, now: f64) -> f64 {
    let age_ms = (now - updated_at).max(0.0);
    if age_ms < 60.0 * 60.0 * 1000.0 {
        0.45
    } else if age_ms < 24.0 * 60.0 * 60.0 * 1000.0 {
        0.25
    } else if age_ms < 7.0 * 24.0 * 60.0 * 60.0 * 1000.0 {
        0.1
    } else {
        0.0
    }
}

pub fn retrieve_memories(
    memories: &mut [OrchestrateMemory],
    topics: &[OrchestrateTopic],
    topic: &OrchestrateTopic,
    query: &str,
    limit: usize,
    budget_chars: usize,
    record_usage: bool,
) -> (Vec<OrchestrateMemory>, String) {
    let q = query.trim();
    let terms = if q.is_empty() {
        Vec::new()
    } else {
        query_terms(q)
    };
    let visible = visible_memories(memories, topics, topic);
    let now = now_ms();
    let mut scored: Vec<(usize, f64, usize, &'static str)> = visible
        .into_iter()
        .map(|(index, visibility)| {
            let memory = &memories[index];
            let content_lower = memory.content.to_lowercase();
            let tag_lower = memory.tags.join(" ").to_lowercase();
            let match_count = terms
                .iter()
                .filter(|term| {
                    content_lower.contains(term.as_str()) || tag_lower.contains(term.as_str())
                })
                .count();
            let mut score = 0.0f64;
            if memory.pinned {
                score += 6.0;
            }
            score += match visibility {
                "global" => 2.2,
                "branch" => 1.8,
                "current" => 2.4,
                "ancestor" => 2.6,
                "sibling" => 0.4,
                _ => 0.0,
            };
            score += match memory.kind.as_str() {
                "decision" => 1.6,
                "summary" => {
                    if visibility == "ancestor" {
                        2.0
                    } else {
                        1.0
                    }
                }
                "preference" => 1.2,
                "fact" => 0.7,
                "openQuestion" | "open_question" => 0.3,
                _ => 0.2,
            };
            score += memory.importance.clamp(0, 5) as f64 * 0.35;
            score += recency_score(memory.updated_at, now);
            if visibility == "sibling" {
                score -= 1.8;
            }
            if match_count > 0 {
                score += (match_count as f64 * 2.1).min(6.0);
            } else if !q.is_empty() && !memory.pinned {
                score -= 2.2;
            }
            (index, score, match_count, visibility)
        })
        .collect();
    scored.sort_by(|left, right| {
        right
            .1
            .partial_cmp(&left.1)
            .unwrap_or(Ordering::Equal)
            .then_with(|| {
                memories[right.0]
                    .importance
                    .cmp(&memories[left.0].importance)
            })
    });

    let max_items = limit.max(1);
    let max_chars = budget_chars.max(200);
    let mut selected: Vec<usize> = Vec::new();
    let mut per_topic: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut sibling_selected = 0usize;
    let mut used_chars = 0usize;
    for (index, _score, _match_count, visibility) in scored {
        if selected.len() >= max_items {
            break;
        }
        if visibility == "sibling" && sibling_selected >= 3 {
            continue;
        }
        let memory = &memories[index];
        let key = memory
            .topic_id
            .clone()
            .unwrap_or_else(|| format!("scope:{}", memory.scope));
        let count = *per_topic.get(&key).unwrap_or(&0);
        if !memory.pinned && count >= 3 {
            continue;
        }
        let line_len = format_memory_line(memory).chars().count();
        if !selected.is_empty() && used_chars + line_len > max_chars {
            continue;
        }
        selected.push(index);
        *per_topic.entry(key).or_insert(0) += 1;
        if visibility == "sibling" {
            sibling_selected += 1;
        }
        used_chars += line_len;
    }

    if record_usage {
        let used_at = now_ms();
        for index in &selected {
            memories[*index].use_count += 1;
            memories[*index].last_used_at = Some(used_at);
        }
    }

    let selected_memories: Vec<OrchestrateMemory> = selected
        .iter()
        .map(|index| memories[*index].clone())
        .collect();
    let prompt_section = if selected_memories.is_empty() {
        String::new()
    } else {
        let lines = selected_memories
            .iter()
            .map(|memory| format!("- {}", format_memory_line(memory)))
            .collect::<Vec<_>>()
            .join("\n");
        format!(
            "[Orca Shared Memory]\n以下记忆由所有话题自动共享；仅在与当前问题相关时使用，不要机械复述。\n{lines}\n[/Orca Shared Memory]"
        )
    };
    (selected_memories, prompt_section)
}

pub fn build_topic_prompt(
    topics: &[OrchestrateTopic],
    topic: &OrchestrateTopic,
    user_text: &str,
    memory_section: &str,
) -> String {
    let path = topic_path(topics, &topic.id);
    let path_titles = path
        .iter()
        .map(|item| item.title.clone())
        .collect::<Vec<_>>()
        .join(" / ");
    let root_title = path
        .first()
        .map(|item| item.title.clone())
        .unwrap_or_else(|| topic.title.clone());
    let mut sections = Vec::new();
    if !memory_section.trim().is_empty() {
        sections.push(memory_section.trim().to_string());
    }
    let mut context = vec![
        "[Orca Topic Context]".to_string(),
        format!(
            "- 话题路径：{}",
            if path_titles.is_empty() {
                &topic.title
            } else {
                &path_titles
            }
        ),
        format!(
            "- 当前节点：{}（{}）",
            topic.title,
            if topic.kind == "main" {
                "主话题"
            } else {
                "子话题"
            }
        ),
        format!("- 根主话题：{root_title}"),
    ];
    if !topic.project_root.trim().is_empty() {
        context.push(format!("- 当前工作树：{}", topic.project_root.trim()));
    }
    if !topic.description.trim().is_empty() {
        context.push(format!("- 话题说明：{}", topic.description.trim()));
    }
    if topic.kind == "subtopic" {
        context.push(
            "- 你正在一个独立的子话题线程中工作；只聚焦当前问题，必要时参考共享记忆。".to_string(),
        );
    } else {
        context.push("- 你正在主话题线程中工作，负责统筹和汇总；必要时参考共享记忆。".to_string());
    }
    context.push("- 使用用户的语言回复。把可持续复用的事实、决策、偏好写成清晰句子，方便系统自动沉淀到共享记忆。".to_string());
    context.push("[/Orca Topic Context]".to_string());
    sections.push(context.join("\n"));
    sections.push(format!("[User Message]\n{}", user_text.trim()));
    sections.join("\n\n")
}

pub fn build_worker_topic_context(
    topics: &[OrchestrateTopic],
    topic: &OrchestrateTopic,
    memory_section: &str,
) -> String {
    let path = topic_path(topics, &topic.id);
    let path_titles = path
        .iter()
        .map(|item| item.title.clone())
        .collect::<Vec<_>>()
        .join(" / ");
    let mut sections = Vec::new();
    if !memory_section.trim().is_empty() {
        sections.push(memory_section.trim().to_string());
    }
    let mut context = vec![
        "[Orca Topic Context · Worktree Worker]".to_string(),
        format!(
            "- 话题路径：{}",
            if path_titles.is_empty() {
                &topic.title
            } else {
                &path_titles
            }
        ),
        format!(
            "- 当前节点：{}（{}）",
            topic.title,
            if topic.kind == "main" {
                "主话题"
            } else {
                "子话题"
            }
        ),
    ];
    if !topic.project_root.trim().is_empty() {
        context.push(format!("- 当前工作树：{}", topic.project_root.trim()));
    }
    if !topic.description.trim().is_empty() {
        context.push(format!("- 话题说明：{}", topic.description.trim()));
    }
    if !topic.summary.trim().is_empty() {
        context.push(format!(
            "- 最新话题摘要：{}",
            truncate_chars(topic.summary.trim(), 800)
        ));
    }
    context.push(
        "- 你正在这个主话题或子话题关联的独立 git worktree 中执行任务；只修改当前 worktree，不要直接改动主分支。".to_string(),
    );
    context.push(
        "- 如果任务涉及持久决策、偏好或事实，请用清晰句子写入最终总结；系统会把结果自动回写到话题线程和共享记忆。".to_string(),
    );
    context.push("[/Orca Topic Context · Worktree Worker]".to_string());
    sections.push(context.join("\n"));
    sections.join("\n\n")
}

pub fn merge_topic_to_parent(
    memories: &mut Vec<OrchestrateMemory>,
    topic: &OrchestrateTopic,
) -> Option<OrchestrateMemory> {
    let summary_key = format!("topic-summary:{}", topic.id);
    let existing_summary = memories
        .iter()
        .find(|memory| memory.source_key.as_deref() == Some(summary_key.as_str()))
        .map(|memory| memory.content.clone());
    let digest = existing_summary.or_else(|| build_topic_digest(topic));
    let content = if let Some(digest) = digest {
        let body = digest
            .strip_prefix(&format!("话题「{}」摘要：", topic.title))
            .unwrap_or(&digest);
        truncate_chars(&format!("汇入自子话题「{}」：{}", topic.title, body), 420)
    } else {
        format!("汇入自子话题「{}」", topic.title)
    };
    let hash = content_hash(&format!("merge:{}:{}", topic.id, content));
    let now = now_ms();
    if let Some(existing) = memories
        .iter_mut()
        .find(|memory| memory.content_hash == hash)
    {
        existing.pinned = true;
        existing.importance = 5;
        existing.kind = "summary".to_string();
        existing.scope = "branch".to_string();
        existing.topic_id = Some(topic.id.clone());
        existing.root_id = Some(topic.root_id.clone());
        existing.source_topic_title = Some(topic.title.clone());
        existing.updated_at = now;
        return Some(existing.clone());
    }
    let memory = OrchestrateMemory {
        id: next_memory_id(),
        source_key: None,
        content,
        content_hash: hash,
        kind: "summary".to_string(),
        scope: "branch".to_string(),
        topic_id: Some(topic.id.clone()),
        root_id: Some(topic.root_id.clone()),
        source_topic_title: Some(topic.title.clone()),
        importance: 5,
        pinned: true,
        tags: vec!["汇入".to_string(), "子话题摘要".to_string()],
        use_count: 0,
        created_at: now,
        updated_at: now,
        last_used_at: None,
    };
    memories.push(memory.clone());
    Some(memory)
}

pub fn make_merge_notice_item(topic: &OrchestrateTopic) -> AgentItem {
    let summary =
        build_topic_digest(topic).unwrap_or_else(|| format!("子话题「{}」已完成。", topic.title));
    let now = now_ms();
    AgentItem {
        id: format!("orca-merge-{}-{}", topic.id, now as u64),
        thread_id: "orca-system".to_string(),
        turn_id: None,
        kind: "assistantMessage".to_string(),
        status: "completed".to_string(),
        title: "Orca".to_string(),
        text: truncate_chars(
            &format!("子话题「{}」已汇入共享记忆。\n{}", topic.title, summary),
            800,
        ),
        detail: None,
        command: None,
        cwd: None,
        output: None,
        exit_code: None,
        duration_ms: None,
        changes: Vec::new(),
        tool_name: None,
        server_name: None,
        created_at_ms: Some(now),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_topic(id: &str, parent: Option<&str>, root: &str, title: &str) -> OrchestrateTopic {
        OrchestrateTopic {
            id: id.to_string(),
            parent_id: parent.map(ToOwned::to_owned),
            root_id: root.to_string(),
            kind: if parent.is_some() {
                "subtopic".to_string()
            } else {
                "main".to_string()
            },
            title: title.to_string(),
            created_at: 1.0,
            updated_at: 1.0,
            ..OrchestrateTopic::default()
        }
    }

    #[test]
    fn extracts_durable_memories_and_ignores_noise() {
        let decision = extract_memories("决定：主话题作为根节点，子话题作为可嵌套的分支节点。");
        assert_eq!(decision.len(), 1);
        assert_eq!(decision[0].kind, "decision");
        assert!(decision[0].content.contains("主话题作为根节点"));

        let preference = extract_memories("偏好：用户喜欢用中文交流。");
        assert_eq!(preference[0].kind, "preference");

        let fact = extract_memories("Orca 的线程绑定到独立的 Codex thread_id，并共享记忆库。");
        assert_eq!(fact[0].kind, "fact");

        assert!(extract_memories("好的，明白了。谢谢！").is_empty());
        assert!(extract_memories("我们应该怎么做？").is_empty());
        assert!(extract_memories("```js\nconst x = () => true;\n```").is_empty());
    }

    #[test]
    fn captures_dedupes_and_retrieves_across_siblings() {
        let main = make_topic("main", None, "main", "Main");
        let a = make_topic("a", Some("main"), "main", "A");
        let b = make_topic("b", Some("main"), "main", "B");
        let other = make_topic("other", None, "other", "Other");
        let topics = vec![main.clone(), a.clone(), b.clone(), other.clone()];
        let mut memories = Vec::new();

        let created = capture_memories(
            &mut memories,
            &a,
            "决定：所有子话题共享同一个记忆库。",
            "user",
        );
        assert_eq!(created.len(), 1);
        let again = capture_memories(
            &mut memories,
            &a,
            "决定：所有子话题共享同一个记忆库。",
            "assistant",
        );
        assert!(again.is_empty());
        capture_memories(&mut memories, &other, "决定：另一棵树的独立决定。", "user");
        memories.push(OrchestrateMemory {
            id: "global-1".to_string(),
            content: "偏好：全局默认用中文。".to_string(),
            content_hash: content_hash("偏好：全局默认用中文。"),
            kind: "preference".to_string(),
            scope: "global".to_string(),
            pinned: true,
            importance: 5,
            created_at: 1.0,
            updated_at: 1.0,
            ..OrchestrateMemory::default()
        });

        let (selected, prompt) =
            retrieve_memories(&mut memories, &topics, &b, "共享记忆库", 8, 1400, true);
        assert!(
            selected
                .iter()
                .any(|memory| memory.content.contains("所有子话题共享"))
        );
        assert!(selected.iter().any(|memory| memory.id == "global-1"));
        assert!(
            selected
                .iter()
                .all(|memory| !memory.content.contains("另一棵树"))
        );
        assert!(prompt.contains("[Orca Shared Memory]"));
        assert!(
            memories
                .iter()
                .find(|memory| memory.id == created[0].id)
                .unwrap()
                .use_count
                >= 1
        );
    }

    #[test]
    fn shares_branch_memories_between_chats_in_same_worktree() {
        let mut chat_a = make_topic("chat-a", None, "chat-a", "Chat A");
        let mut chat_b = make_topic("chat-b", None, "chat-b", "Chat B");
        chat_a.project_root = "D:/Repo-worktrees/feature-x".to_string();
        chat_b.project_root = "D:\\Repo-worktrees\\feature-x".to_string();
        let topics = vec![chat_a.clone(), chat_b.clone()];
        let mut memories = Vec::new();
        capture_memories(
            &mut memories,
            &chat_a,
            "决定：这个工作树里的所有对话共享上下文和记忆。",
            "user",
        );
        let (selected, prompt) =
            retrieve_memories(&mut memories, &topics, &chat_b, "共享记忆库", 8, 1200, true);
        assert!(selected.iter().any(|memory| {
            memory
                .content
                .contains("这个工作树里的所有对话共享上下文和记忆")
        }));
        assert!(prompt.contains("[Orca Shared Memory]"));
    }

    #[test]
    fn upserts_topic_summary_and_merges_it_into_parent_memory() {
        let main = make_topic("main", None, "main", "Main");
        let child = make_topic("child", Some("main"), "main", "Child");
        let mut child_topic = child.clone();
        child_topic.project_root = "D:/Repo-worktrees/checkout".to_string();
        child_topic.transcript.push(AgentItem {
            id: "u1".to_string(),
            thread_id: "t1".to_string(),
            turn_id: None,
            kind: "userMessage".to_string(),
            status: "completed".to_string(),
            title: "You".to_string(),
            text: "这个子话题讨论什么？".to_string(),
            detail: None,
            command: None,
            cwd: None,
            output: None,
            exit_code: None,
            duration_ms: None,
            changes: Vec::new(),
            tool_name: None,
            server_name: None,
            created_at_ms: Some(1.0),
        });
        child_topic.transcript.push(AgentItem {
            id: "a1".to_string(),
            thread_id: "t1".to_string(),
            turn_id: None,
            kind: "assistantMessage".to_string(),
            status: "completed".to_string(),
            title: "Orca".to_string(),
            text: "决定：子话题摘要会回填主话题。".to_string(),
            detail: None,
            command: None,
            cwd: None,
            output: None,
            exit_code: None,
            duration_ms: None,
            changes: Vec::new(),
            tool_name: None,
            server_name: None,
            created_at_ms: Some(2.0),
        });
        let mut memories = Vec::new();
        let summary = upsert_topic_summary(&mut memories, &child_topic).expect("summary");
        assert_eq!(summary.scope, "topic");
        assert_eq!(summary.kind, "summary");
        let summary_again =
            upsert_topic_summary(&mut memories, &child_topic).expect("summary again");
        assert_eq!(summary.id, summary_again.id);
        let merged = merge_topic_to_parent(&mut memories, &child_topic).expect("merged");
        assert!(merged.pinned);
        assert!(merged.content.contains("汇入自子话题「Child」"));
        let notice = make_merge_notice_item(&child_topic);
        assert!(notice.text.contains("已汇入共享记忆"));
        let topics = vec![main, child_topic];
        let prompt = build_topic_prompt(&topics, &topics[1], "继续", "");
        assert!(prompt.contains("Main / Child"));
        assert!(prompt.contains("当前工作树：D:/Repo-worktrees/checkout"));
    }
}
