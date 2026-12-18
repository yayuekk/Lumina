# Codex ↔ Claude Code Rule / Skill Sync Rule

本规则约束所有项目级 Rule 与 Skill 的维护方式。

## 触发语义

当用户说以下任意表达时，默认表示**同时为 Codex 和 Claude Code 添加或更新**对应内容：

- “添加 rule 和 skill”
- “加一个 rule 和 skill”
- “添加 rule/skill”
- “add rule and skill”
- “sync rule and skill”
- “更新 rule 和 skill”

除非用户明确说只针对 Codex 或只针对 Claude Code，否则禁止只更新一侧。

## Codex 侧路径

- 项目入口：`AGENTS.md`
- 规则：`.agents/rules/<name>.md`
- Skill：`.agents/skills/<name>/SKILL.md`
- Skill 元数据：`.agents/skills/<name>/agents/openai.yaml`（可选）
- Skill 资源：`.agents/skills/<name>/{references,scripts,assets}/`

## Claude Code 侧路径

- 项目入口：`CLAUDE.md`
- 规则：`.claude/rules/<name>.md`
- Skill：`.claude/skills/<name>/SKILL.md`
- Skill 资源：`.claude/skills/<name>/{references,scripts,assets}/`

## 同步要求

1. 规则文件在 `.agents/rules/` 与 `.claude/rules/` 各保存一份，内容保持同步。
2. Skill 在 `.agents/skills/` 与 `.claude/skills/` 各保存一份；`SKILL.md` 正文与脚本/引用资源保持一致。
3. 同步更新 `AGENTS.md` 与 `CLAUDE.md` 中的入口说明。
4. 执行脚本必须放到两个 skill 目录中，保持字节一致。
5. 完成后校验镜像文件哈希并报告两侧路径。
6. 若存在平台差异，必须在两侧文档中明确记录，避免静默漂移。

## 当前已镜像项

- `lumina-ide-ui`
- `rust-cargo-cleanup`
- `lumina-plugin-system`
- `codex-claude-sync`
- `rust-build-speed`

