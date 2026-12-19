# Changelog

## Unreleased

## 0.1.0 — 2026-12-19

First release.

- opencode v2 plugin: picks a profile from the first message (signals, `#tag`), applies session permissions and rules
- Layers: core → shared → team → me → workspace
- One repo for an organization: `loadout.jsonc`, `shared/`, `teams/<name>/`
- Team lookup by repo, git email or GitLab groups
- `extends: <team>/<profile>`, `loadout browse`, `loadout copy`, `loadout registry check`
- CLI: `init`, `whoami`, `which`, `doctor`, `profile new`, `team new|use|unpin|add`, `sync`
