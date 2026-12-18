use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use lumina_protocol::{GitChangedFile, GitWorktreeEntry, WorkspaceGitChanges};

const MAX_DIFF_BYTES: usize = 1024 * 1024;
const MAX_UNTRACKED_BYTES: u64 = 2 * 1024 * 1024;

struct GitOutput {
    success: bool,
    stdout: String,
    stderr: String,
}

pub fn collect_workspace_changes(
    cwd: Option<String>,
    requested_base: Option<String>,
    fallback_root: Option<PathBuf>,
) -> WorkspaceGitChanges {
    let directory = resolve_directory(cwd, fallback_root);
    let Some(directory) = directory else {
        return unavailable("Workspace folder is unavailable.");
    };
    match collect_in_directory(&directory, requested_base.as_deref()) {
        Ok(changes) => changes,
        Err(message) => unavailable(message),
    }
}

pub fn remove_git_worktree(repo_root: String, path: String, force: bool) -> Result<(), String> {
    let repo = PathBuf::from(repo_root.trim());
    if !repo.is_dir() {
        return Err("Repository folder is unavailable.".to_string());
    }
    let target = PathBuf::from(path.trim());
    if !target.is_dir() {
        return Err("Worktree folder no longer exists.".to_string());
    }
    let repo_canonical = repo
        .canonicalize()
        .map_err(|error| format!("Unable to resolve repository folder: {error}"))?;
    let target_canonical = target
        .canonicalize()
        .map_err(|error| format!("Unable to resolve worktree folder: {error}"))?;
    if repo_canonical == target_canonical {
        return Err(
            "The primary worktree cannot be removed. Remove the project instead.".to_string(),
        );
    }
    let path_text = target_canonical.to_string_lossy().into_owned();
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(path_text.as_str());
    let output = run_git(&repo_canonical, &args)?;
    if !output.success {
        return Err(normalize_git_error(
            &output.stderr,
            "Unable to remove Git worktree.",
        ));
    }
    Ok(())
}
fn unavailable(message: impl Into<String>) -> WorkspaceGitChanges {
    WorkspaceGitChanges {
        available: false,
        error: Some(message.into()),
        root: None,
        branch: String::new(),
        base_ref: None,
        branches: Vec::new(),
        local_branches: Vec::new(),
        worktrees: Vec::new(),
        additions: 0,
        deletions: 0,
        files: Vec::new(),
    }
}

fn resolve_directory(cwd: Option<String>, fallback_root: Option<PathBuf>) -> Option<PathBuf> {
    let requested = cwd
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .and_then(|path| {
            if path.is_dir() {
                Some(path)
            } else if path.is_file() {
                path.parent().map(Path::to_path_buf)
            } else {
                None
            }
        });
    requested
        .or_else(|| fallback_root.filter(|path| path.is_dir()))
        .or_else(|| std::env::current_dir().ok().filter(|path| path.is_dir()))
}

fn collect_in_directory(
    directory: &Path,
    requested_base: Option<&str>,
) -> Result<WorkspaceGitChanges, String> {
    let root_output = run_git(directory, &["rev-parse", "--show-toplevel"])?;
    if !root_output.success {
        return Err(normalize_git_error(
            &root_output.stderr,
            "This workspace is not a Git repository.",
        ));
    }
    let root_text = root_output.stdout.trim();
    if root_text.is_empty() {
        return Err("This workspace is not a Git repository.".to_string());
    }
    let root = PathBuf::from(root_text);

    let branch = detect_branch(&root);
    let base_ref = detect_base_ref(&root, requested_base);
    let branches = detect_branches(&root, &branch, base_ref.as_deref());
    let local_branches = detect_local_branches(&root);
    let worktrees = list_git_worktrees(&root);

    let mut files = if let Some(base) = base_ref.as_deref() {
        load_tracked_changes(&root, base)?
    } else {
        Vec::new()
    };
    append_untracked_files(&root, &mut files)?;
    files.sort_by(|left, right| left.path.cmp(&right.path));

    let additions = files.iter().map(|file| file.additions).sum();
    let deletions = files.iter().map(|file| file.deletions).sum();

    Ok(WorkspaceGitChanges {
        available: true,
        error: None,
        root: Some(root.to_string_lossy().into_owned()),
        branch,
        base_ref,
        branches,
        local_branches,
        worktrees,
        additions,
        deletions,
        files,
    })
}

fn run_git(directory: &Path, args: &[&str]) -> Result<GitOutput, String> {
    let mut command = Command::new("git");
    command
        .current_dir(directory)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::hide_console_window(&mut command);
    let output = command
        .output()
        .map_err(|error| format!("Unable to run Git: {error}"))?;
    Ok(GitOutput {
        success: output.status.success(),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    })
}

fn normalize_git_error(stderr: &str, fallback: &str) -> String {
    let message = stderr
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("warning:"))
        .unwrap_or(fallback);
    message
        .strip_prefix("fatal: ")
        .unwrap_or(message)
        .to_string()
}

fn detect_branch(root: &Path) -> String {
    if let Ok(output) = run_git(root, &["branch", "--show-current"]) {
        let branch = output.stdout.trim();
        if output.success && !branch.is_empty() {
            return branch.to_string();
        }
    }
    run_git(root, &["rev-parse", "--short", "HEAD"])
        .ok()
        .map(|output| output.stdout.trim().to_string())
        .filter(|value| !value.is_empty())
        .map(|hash| format!("detached@{hash}"))
        .unwrap_or_else(|| "HEAD".to_string())
}

fn git_ref_exists(root: &Path, reference: &str) -> bool {
    let spec = format!("{reference}^{{commit}}");
    run_git(root, &["rev-parse", "--verify", "--quiet", &spec])
        .map(|output| output.success)
        .unwrap_or(false)
}

fn detect_base_ref(root: &Path, requested: Option<&str>) -> Option<String> {
    if let Some(requested) = requested.map(str::trim).filter(|value| !value.is_empty()) {
        if git_ref_exists(root, requested) {
            return Some(requested.to_string());
        }
    }
    if let Ok(output) = run_git(
        root,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    ) {
        let upstream = output.stdout.trim();
        if output.success && !upstream.is_empty() && git_ref_exists(root, upstream) {
            return Some(upstream.to_string());
        }
    }
    if let Ok(output) = run_git(
        root,
        &[
            "symbolic-ref",
            "--quiet",
            "--short",
            "refs/remotes/origin/HEAD",
        ],
    ) {
        let remote_head = output.stdout.trim();
        if output.success && !remote_head.is_empty() && git_ref_exists(root, remote_head) {
            return Some(remote_head.to_string());
        }
    }
    for candidate in ["origin/main", "origin/master", "main", "master"] {
        if git_ref_exists(root, candidate) {
            return Some(candidate.to_string());
        }
    }
    if git_ref_exists(root, "HEAD") {
        Some("HEAD".to_string())
    } else {
        None
    }
}

fn detect_branches(root: &Path, branch: &str, base_ref: Option<&str>) -> Vec<String> {
    let mut branches = Vec::new();
    let mut seen = HashSet::new();
    let push = |value: &str, branches: &mut Vec<String>, seen: &mut HashSet<String>| {
        let value = value.trim();
        if value.is_empty() || value.ends_with("/HEAD") || !seen.insert(value.to_string()) {
            return;
        }
        branches.push(value.to_string());
    };

    push(branch, &mut branches, &mut seen);
    if let Some(base) = base_ref {
        push(base, &mut branches, &mut seen);
    }
    if let Ok(output) = run_git(
        root,
        &[
            "for-each-ref",
            "--format=%(refname:short)",
            "refs/heads",
            "refs/remotes",
        ],
    ) {
        if output.success {
            for line in output.stdout.lines() {
                push(line, &mut branches, &mut seen);
            }
        }
    }
    branches
}

fn detect_local_branches(root: &Path) -> Vec<String> {
    let mut branches = Vec::new();
    let mut seen = HashSet::new();
    let push = |value: &str, branches: &mut Vec<String>, seen: &mut HashSet<String>| {
        let value = value.trim();
        if value.is_empty() || value.ends_with("/HEAD") || !seen.insert(value.to_string()) {
            return;
        }
        branches.push(value.to_string());
    };
    if let Ok(output) = run_git(
        root,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
    ) {
        if output.success {
            for line in output.stdout.lines() {
                push(line, &mut branches, &mut seen);
            }
        }
    }
    branches
}

fn list_git_worktrees(root: &Path) -> Vec<GitWorktreeEntry> {
    let Ok(output) = run_git(root, &["worktree", "list", "--porcelain"]) else {
        return Vec::new();
    };
    if !output.success {
        return Vec::new();
    }
    let mut entries: Vec<GitWorktreeEntry> = Vec::new();
    let mut current: Option<GitWorktreeEntry> = None;
    for raw_line in output.stdout.lines() {
        let line = raw_line.trim_end();
        if line.trim().is_empty() {
            if let Some(entry) = current.take() {
                entries.push(entry);
            }
            continue;
        }
        if let Some(path) = line.strip_prefix("worktree ") {
            if let Some(entry) = current.take() {
                entries.push(entry);
            }
            current = Some(GitWorktreeEntry {
                path: path.to_string(),
                branch: String::new(),
                head: String::new(),
                is_main: entries.is_empty(),
                bare: false,
                detached: false,
                locked: false,
            });
            continue;
        }
        let Some(entry) = current.as_mut() else {
            continue;
        };
        if let Some(head) = line.strip_prefix("HEAD ") {
            entry.head = head.to_string();
        } else if let Some(branch) = line.strip_prefix("branch refs/heads/") {
            entry.branch = branch.to_string();
        } else if line == "bare" {
            entry.bare = true;
        } else if line == "detached" {
            entry.detached = true;
        } else if line == "locked" || line.starts_with("locked ") {
            entry.locked = true;
        }
    }
    if let Some(entry) = current {
        entries.push(entry);
    }
    entries
}

fn load_tracked_changes(root: &Path, base_ref: &str) -> Result<Vec<GitChangedFile>, String> {
    let output = run_git(
        root,
        &[
            "-c",
            "core.quotepath=false",
            "-c",
            "color.ui=false",
            "diff",
            "--no-ext-diff",
            "--no-color",
            "--unified=3",
            "--find-renames",
            base_ref,
            "--",
        ],
    )?;
    if !output.success {
        return Err(normalize_git_error(
            &output.stderr,
            "Unable to read Git changes.",
        ));
    }
    Ok(parse_unified_patch(&output.stdout))
}

#[derive(Default)]
struct PatchBuilder {
    path: String,
    old_path: Option<String>,
    status: String,
    additions: u32,
    deletions: u32,
    binary: bool,
    truncated: bool,
    in_hunk: bool,
    diff: String,
}

impl PatchBuilder {
    fn new() -> Self {
        Self {
            status: "modified".to_string(),
            ..Self::default()
        }
    }

    fn append_hunk_line(&mut self, line: &str) {
        if line.starts_with("@@") {
            self.in_hunk = true;
            self.append_raw(line);
            return;
        }
        if !self.in_hunk {
            return;
        }
        match line.as_bytes().first().copied() {
            Some(b'+') => self.additions = self.additions.saturating_add(1),
            Some(b'-') => self.deletions = self.deletions.saturating_add(1),
            _ => {}
        }
        self.append_raw(line);
    }

    fn append_raw(&mut self, line: &str) {
        if self.truncated {
            return;
        }
        let needed = line.len() + usize::from(!self.diff.is_empty());
        if self.diff.len().saturating_add(needed) > MAX_DIFF_BYTES {
            self.truncated = true;
            return;
        }
        if !self.diff.is_empty() {
            self.diff.push('\n');
        }
        self.diff.push_str(line);
    }

    fn finish(self) -> GitChangedFile {
        GitChangedFile {
            path: self.path,
            old_path: self.old_path,
            status: self.status,
            additions: self.additions,
            deletions: self.deletions,
            binary: self.binary,
            truncated: self.truncated,
            diff: self.diff,
        }
    }
}

pub(crate) fn parse_unified_patch(patch: &str) -> Vec<GitChangedFile> {
    let mut files = Vec::new();
    let mut current: Option<PatchBuilder> = None;

    for raw in patch.lines() {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if line.starts_with("diff --git ") {
            if let Some(builder) = current.take() {
                if !builder.path.is_empty() {
                    files.push(builder.finish());
                }
            }
            let mut builder = PatchBuilder::new();
            if let Some((old_path, new_path)) = parse_diff_git_header(line) {
                builder.old_path = Some(old_path);
                builder.path = new_path;
            }
            current = Some(builder);
            continue;
        }

        let Some(builder) = current.as_mut() else {
            continue;
        };

        if builder.in_hunk {
            builder.append_hunk_line(line);
            continue;
        }

        if line.starts_with("@@") {
            builder.append_hunk_line(line);
        } else if line.starts_with("new file mode ") {
            builder.status = "added".to_string();
            builder.old_path = None;
        } else if line.starts_with("deleted file mode ") {
            builder.status = "deleted".to_string();
        } else if let Some(value) = line.strip_prefix("rename from ") {
            builder.old_path = Some(normalize_git_path(value));
            builder.status = "renamed".to_string();
        } else if let Some(value) = line.strip_prefix("rename to ") {
            builder.path = normalize_git_path(value);
            builder.status = "renamed".to_string();
        } else if let Some(value) = line.strip_prefix("copy from ") {
            builder.old_path = Some(normalize_git_path(value));
            builder.status = "added".to_string();
        } else if let Some(value) = line.strip_prefix("copy to ") {
            builder.path = normalize_git_path(value);
            builder.status = "added".to_string();
        } else if let Some(value) = line.strip_prefix("--- ") {
            let value = value.trim();
            if value == "/dev/null" {
                builder.old_path = None;
                builder.status = "added".to_string();
            } else if builder.status != "renamed" {
                builder.old_path = Some(normalize_git_path(value));
            }
        } else if let Some(value) = line.strip_prefix("+++ ") {
            let value = value.trim();
            if value == "/dev/null" {
                builder.status = "deleted".to_string();
            } else {
                builder.path = normalize_git_path(value);
            }
        } else if line.starts_with("Binary files ") || line == "GIT binary patch" {
            builder.binary = true;
        }
    }

    if let Some(builder) = current {
        if !builder.path.is_empty() {
            files.push(builder.finish());
        }
    }
    files
}

fn parse_diff_git_header(line: &str) -> Option<(String, String)> {
    let rest = line.strip_prefix("diff --git a/")?;
    let split = rest.rfind(" b/")?;
    let old_path = normalize_git_path(&rest[..split]);
    let new_path = normalize_git_path(&rest[split + 3..]);
    Some((old_path, new_path))
}

fn normalize_git_path(value: &str) -> String {
    let trimmed = value.trim();
    let unquoted = if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        unescape_git_quoted(&trimmed[1..trimmed.len() - 1])
    } else {
        trimmed.to_string()
    };
    unquoted
        .strip_prefix("a/")
        .or_else(|| unquoted.strip_prefix("b/"))
        .unwrap_or(&unquoted)
        .replace('\\', "/")
}

fn unescape_git_quoted(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    let mut chars = value.chars();
    while let Some(ch) = chars.next() {
        if ch != '\\' {
            output.push(ch);
            continue;
        }
        let Some(next) = chars.next() else {
            output.push('\\');
            break;
        };
        match next {
            'n' => output.push('\n'),
            't' => output.push('\t'),
            'r' => output.push('\r'),
            '\\' => output.push('\\'),
            '"' => output.push('"'),
            other => {
                output.push('\\');
                output.push(other);
            }
        }
    }
    output
}

fn append_untracked_files(root: &Path, files: &mut Vec<GitChangedFile>) -> Result<(), String> {
    let output = run_git(
        root,
        &[
            "-c",
            "core.quotepath=false",
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=all",
        ],
    )?;
    if !output.success {
        return Ok(());
    }
    let existing: HashSet<String> = files.iter().map(|file| file.path.clone()).collect();
    let mut seen = existing;

    for entry in output.stdout.split('\0') {
        if entry.len() < 4 || !entry.starts_with("?? ") {
            continue;
        }
        let path = normalize_git_path(&entry[3..]);
        if path.is_empty() || !seen.insert(path.clone()) {
            continue;
        }
        let absolute = root.join(&path);
        let Ok(metadata) = std::fs::metadata(&absolute) else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        if metadata.len() > MAX_UNTRACKED_BYTES {
            files.push(GitChangedFile {
                path,
                old_path: None,
                status: "added".to_string(),
                additions: 0,
                deletions: 0,
                binary: true,
                truncated: true,
                diff: String::new(),
            });
            continue;
        }
        let Ok(bytes) = std::fs::read(&absolute) else {
            continue;
        };
        if bytes.contains(&0) {
            files.push(GitChangedFile {
                path,
                old_path: None,
                status: "added".to_string(),
                additions: 0,
                deletions: 0,
                binary: true,
                truncated: false,
                diff: String::new(),
            });
            continue;
        }

        let text = String::from_utf8_lossy(&bytes);
        let lines: Vec<&str> = text.lines().collect();
        let mut diff = String::new();
        let mut truncated = false;
        if !lines.is_empty() {
            let header = format!("@@ -0,0 +1,{} @@", lines.len());
            diff.push_str(&header);
            for line in &lines {
                let needed = line.len() + 2;
                if diff.len().saturating_add(needed) > MAX_DIFF_BYTES {
                    truncated = true;
                    break;
                }
                diff.push('\n');
                diff.push('+');
                diff.push_str(line);
            }
        }

        files.push(GitChangedFile {
            path,
            old_path: None,
            status: "added".to_string(),
            additions: lines.len() as u32,
            deletions: 0,
            binary: false,
            truncated,
            diff,
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_modified_added_deleted_renamed_and_binary_files() {
        let patch = "\
diff --git a/src/session.ts b/src/session.ts
index 1111111..2222222 100644
--- a/src/session.ts
+++ b/src/session.ts
@@ -1,2 +1,3 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
diff --git a/new.txt b/new.txt
new file mode 100644
--- /dev/null
+++ b/new.txt
@@ -0,0 +1,2 @@
+one
+two
diff --git a/old.txt b/old.txt
deleted file mode 100644
--- a/old.txt
+++ /dev/null
@@ -1 +0,0 @@
-gone
diff --git a/old-name.ts b/new-name.ts
similarity index 100%
rename from old-name.ts
rename to new-name.ts
diff --git a/logo.png b/logo.png
Binary files a/logo.png and b/logo.png differ
";
        let files = parse_unified_patch(patch);
        assert_eq!(files.len(), 5);
        assert_eq!(files[0].path, "src/session.ts");
        assert_eq!(files[0].status, "modified");
        assert_eq!((files[0].additions, files[0].deletions), (2, 1));
        assert_eq!(files[1].path, "new.txt");
        assert_eq!(files[1].status, "added");
        assert_eq!((files[1].additions, files[1].deletions), (2, 0));
        assert_eq!(files[2].path, "old.txt");
        assert_eq!(files[2].status, "deleted");
        assert_eq!((files[2].additions, files[2].deletions), (0, 1));
        assert_eq!(files[3].path, "new-name.ts");
        assert_eq!(files[3].old_path.as_deref(), Some("old-name.ts"));
        assert_eq!(files[3].status, "renamed");
        assert!(files[4].binary);
    }

    #[test]
    fn collects_tracked_and_untracked_changes_from_a_real_repository() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or_default();
        let directory = std::env::temp_dir().join(format!(
            "lumina-git-changes-{}-{unique}",
            std::process::id()
        ));
        std::fs::create_dir_all(directory.join("src")).expect("create temp repo");
        std::fs::write(directory.join("src/session.ts"), "one\ntwo\nthree\n")
            .expect("write tracked file");
        let git = |args: &[&str]| {
            let status = Command::new("git")
                .current_dir(&directory)
                .args(args)
                .status()
                .expect("run git");
            assert!(status.success(), "git {args:?} failed");
        };
        git(&["init", "-q"]);
        git(&["add", "."]);
        git(&[
            "-c",
            "user.name=Lumina Test",
            "-c",
            "user.email=lumina@example.test",
            "commit",
            "-q",
            "-m",
            "initial",
        ]);

        std::fs::write(
            directory.join("src/session.ts"),
            "one\nchanged\nthree\nfour\n",
        )
        .expect("modify tracked file");
        std::fs::write(directory.join("new.txt"), "alpha\nbeta\n").expect("write untracked file");

        let changes =
            collect_workspace_changes(Some(directory.to_string_lossy().into_owned()), None, None);
        assert!(changes.available, "{:?}", changes.error);
        assert_eq!(changes.additions, 4);
        assert_eq!(changes.deletions, 1);
        let tracked = changes
            .files
            .iter()
            .find(|file| file.path == "src/session.ts")
            .expect("tracked file");
        assert_eq!((tracked.additions, tracked.deletions), (2, 1));
        assert!(tracked.diff.starts_with("@@"));
        let untracked = changes
            .files
            .iter()
            .find(|file| file.path == "new.txt")
            .expect("untracked file");
        assert_eq!(untracked.status, "added");
        assert_eq!((untracked.additions, untracked.deletions), (2, 0));

        let _ = std::fs::remove_dir_all(&directory);
    }
}
