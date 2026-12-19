# loadout

**Task-aware profiles for [opencode](https://opencode.ai).** You install it once. After that, every session picks the right
MCP tools, skills, rules and permissions for the job by itself: investigating an incident, building a feature,
reviewing a PR or running UAT. Teams keep their profiles in a git repo, and loadout pulls updates in the background.

```
$ cd ~/work/orders-api && opencode
> order-api is throwing 5xx since 14:00, what happened?

🎒 investigate (signals: 5xx, order-api)
Let me start with the runbook…
```

[Türkçe kısa kılavuz](docs/README.tr.md)

## Why

If you connect many MCP servers and install many skills, every session sees all of them:

- The model has to choose among tools and skills that have nothing to do with the task. Unrelated skills also cost context.
- Write tools (create ticket, merge, delete) stay open even while you only investigate.
- "Investigate an incident" and "run UAT" call for different rules, but the agent gets the same instructions for both.
- Every team has its own setup. Copies drift apart, and nobody knows which version is current.

Tools that switch profiles by hand already exist. loadout picks the profile **from what you type**, picks the **team from the
folder you are in**, and stacks **core → team → personal** layers. You never run a command to switch.

## How it works

1. **Team.** Each team's `match` globs are checked against your working folder and its git remote, e.g. `~/work/payments-*/**`.
   Team packs are git repos (GitLab, GitHub, …). loadout clones a pack on first use, refreshes it every few hours in the
   background, and keeps the last working copy when you are offline.
2. **Profile.** The first message of a session is scored against every profile's `signals` (keywords 1 point, regex 2 points).
   The best match wins. With no match, the default profile is used. Put `#uat` in a message to choose explicitly.
3. **Apply.** The profile becomes session permissions (opencode v2): MCP tools and skills outside the profile are hidden and
   denied, and the profile's own `ask`/`deny` rules are added. Its rules text joins the system prompt. Subagents inherit all of it.
4. **Tell you.** The first line of the answer names the profile and the reason. Type `/loadout` to see everything.

Details: [docs/how-it-works.md](docs/how-it-works.md)

## Install

Requirements: **opencode v2**, **git**. The CLI also needs **Node ≥ 22.18**.

```bash
git clone https://github.com/huseyinberk/loadout.git
cd loadout && npm install && npm link     # puts `loadout` on your PATH
loadout init                              # creates ~/.config/loadout and adds the plugin to opencode
loadout doctor
```

`loadout init` adds this folder to the `plugins` list in `~/.config/opencode/opencode.json` (it keeps a backup).
To do that yourself:

```jsonc
{ "plugins": ["/path/to/loadout"] }
```

## Add your team

```bash
loadout team add payments git+ssh://git@gitlab.example.com/payments/loadout-pack.git#main \
  --match '~/work/payments-*/**,*gitlab.example.com*payments/*'
```

Starting a new team pack? `loadout pack init ./payments-loadout-pack` gives you a template. Push it to your git host and add
it as above. Whatever is in that repo is what the team gets. See [docs/team-packs.md](docs/team-packs.md).

You can belong to several teams. The folder decides which one applies. Use `/loadout team <name>` to override that for a folder.

## Configuration

```
~/.config/loadout/
├── config.jsonc            teams, default team, default profile, update interval
└── me/                     your personal layer, applied on top of whichever team is active
    ├── profiles/*.md
    ├── skills/<name>/SKILL.md
    └── mcp.json
```

A repo or workspace can carry its own `.loadout/` folder with the same layout plus an optional `config.jsonc`. It is found from
any subfolder.

**Layers, from bottom to top: core → team → me → workspace.** A profile with the same name in a higher layer is merged into
the lower one: lists are appended, rules text is appended. Add `replace: true` to replace it instead, or `extends: <name>` to
start a new profile from an existing one.

`config.jsonc`:
```jsonc
{
  "teams": {
    "payments": {
      "source": "git+ssh://git@gitlab.example.com/payments/loadout-pack.git#main",   // or a local folder
      "match": ["~/work/payments-*/**", "*gitlab.example.com*payments/*"],
      "description": "Payments team"
    }
  },
  "default_team": "payments",        // when no team matches
  "default_profile": "general",      // when the first message has no signal
  "update_interval_hours": 6
}
```

A profile (`profiles/investigate.md`):
```md
---
name: investigate
description: Incident / alert root-cause analysis
priority: 2
signals:
  keywords: [incident, alert, 5xx]
  patterns: ["\\bINC-\\d+", "grafana\\."]
mcp:                      # omit to leave MCP tools alone
  allow: ["grafana_*", "loki_*"]
  ask: ["jira_create*"]
skills:                   # omit to leave skills alone
  allow: ["runbook", "log-*"]
permissions:              # opencode v2 permission rules, passed through
  - { action: edit, resource: "*", effect: ask }
---
Write 2-4 hypotheses and check each against evidence before concluding.
```
Full reference: [docs/profiles.md](docs/profiles.md). Built-in profiles: `general`, `investigate`, `feature`, `review`, `uat`
(see [core/profiles](core/profiles)).

## Commands

In opencode:

| | |
|---|---|
| `#name` anywhere in a message | switch to that profile (the tag is removed from the message) |
| `/loadout` | team, profile, layers, config files |
| `/loadout use <profile>` | switch profile |
| `/loadout team <team>` · `/loadout team-auto` | override the team for this folder · back to automatic |
| `/loadout sync` · `/loadout reload` | fetch the team pack now · reload files after editing |

In the terminal:

| | |
|---|---|
| `loadout which [dir] -p "first message"` | which team and profile would apply, with scores and the resulting permissions |
| `loadout doctor` | check opencode, the plugin registration, configs, team packs and profiles |
| `loadout team add/list/remove/default` | manage teams |
| `loadout sync [team]` | fetch git team packs |
| `loadout profile new <name> [--me \| --team <t> \| --workspace]` | scaffold a profile |
| `loadout pack init <folder>` | scaffold a team pack repo |

## Try the demo

```bash
cd examples/demo/alpha-orders
loadout which -p "order-api is throwing 5xx, what happened?"
opencode run "order-api is throwing 5xx, what happened?"
```
`examples/demo` has two teams and loads the plugin only for that folder. Nothing gets installed.

## Notes

- **opencode v2 only.** loadout uses the v2 plugin API: session permissions, prompt and context hooks.
- **MCP context.** With opencode v2 Code Mode on (the default), MCP tool schemas do not go into the prompt up front. The gain
  from hiding MCP tools is relevance and safety: hidden tools cannot be found or called. Hiding skills does shrink the prompt.
- **Switching mid-session.** The new permissions take effect immediately. opencode tells the model about changed skills and tools
  at the next step.
- **Status in the TUI.** For now `/loadout` output arrives as a message in the session, so the model may reply to it briefly.

## Roadmap

- [ ] TUI toast for `/loadout` and profile changes
- [ ] Optional small-model classifier when signals are weak
- [ ] Context intake: a Jira key or an alert link pulls in the issue, MRs or dashboards when the session starts
- [ ] Usage stats: which profiles are chosen, how often they are corrected
- [ ] Generate Cursor / Codex config from the same profiles

## Development

```bash
npm install
npm test          # unit + git sync + CLI tests
npm run typecheck
```

MIT
