# Profile reference

A profile is a Markdown file in `profiles/` of any layer. It has YAML frontmatter at the top, and the body below it
holds the rules.

```md
---
name: investigate            # defaults to the file name
description: One line; shown in /loadout and `loadout which`
priority: 2                  # tie-breaker when two profiles score the same (higher wins)
extends: general             # start from another profile; `team/profile` borrows another team's
replace: false               # true: replace the same-named profile from lower layers instead of merging
signals:
  keywords: [incident, "root cause"]      # 1 point each, case-insensitive, whole word/phrase
  patterns: ["\\bINC-\\d+"]                # 2 points each, JavaScript regex, case-insensitive
mcp:
  allow: ["grafana_*"]       # MCP tools kept visible; every other MCP server's tools are denied
  ask:   ["jira_create*"]    # visible but need approval
  deny:  ["grafana_delete*"] # denied even if allow matched
skills:
  allow: ["runbook", "log-*"]   # skills kept visible; others hidden
  deny:  []
permissions:                 # raw opencode v2 rules, appended last
  - { action: edit, resource: "*", effect: ask }
  - { action: shell, resource: "git push*", effect: deny }
---
Body: rules for the model while this profile is active. Added to the system prompt.
```

## Selection

1. A `#name` tag in the message that names an existing profile wins, and the tag is removed from the message.
2. Otherwise each profile is scored against the message. The highest score wins, and `priority` breaks ties.
3. With a score of 0 everywhere, `default_profile` (default `general`) is used.

The profile is chosen on the first message of a session. Later messages change it only through a `#tag` or `/loadout use`.
One exception: a session that fell back to the default profile moves up to the first profile that gets a real signal.

Check how a message would be scored without starting opencode:

```bash
loadout which -p "INC-4411 payments latency spike"
```

## MCP and skill names

MCP tool names follow opencode: `<server>_<tool>`. Characters other than letters, digits, `_` and `-` in the server name
become `_`. So `allow: ["grafana_*"]` keeps every tool of the `grafana` server.

When a profile has an `mcp:` block, loadout first denies `<server>_*` for **every** connected server and then applies `allow`,
`ask` and `deny` in that order. opencode uses the last matching rule. If a profile has no `mcp:` block, MCP tools are left as
they are. `skills:` works the same way with the `skill` permission.

## Merging across layers

Layers: `core → shared → team → me → workspace` (`.loadout/` folders from the filesystem root down to the current folder).

When a higher layer has a profile with the same name:
- `signals`, `mcp` and `skills` lists are appended (duplicates removed)
- `permissions` are appended
- the rules text is appended below
- `description` and `priority` are replaced when they are set

`replace: true` discards the lower definitions. `extends: other` copies `other` and then merges this file on top of it.
`extends: payments/investigate` does the same with the payments team's effective `investigate` (core → shared → payments),
so you follow their changes. Rule paragraphs that appear twice are kept once.
