# loadout

**Task-aware profiles for [opencode](https://opencode.ai), shared across the teams of an organization.**

You install it once. After that, every session picks the right MCP tools, skills, rules and permissions for the job by
itself: investigating an incident, building a feature, reviewing a PR or running UAT. Every team's profiles live
side by side in one repo, so teams can see what the others use, copy it and build on it.

```
$ cd ~/work/orders-api && opencode
> order-api is throwing 5xx since 14:00, what happened?

🎒 investigate (signals: 5xx, order-api)
Let me start with the runbook…
```

[Türkçe kılavuz](docs/README.tr.md)

## The idea

```
loadout/                     ← this repo. An organization forks or copies it (e.g. to its GitLab)
├── loadout.jsonc            organization settings: how a person's team is found, defaults
├── shared/                  company-wide layer: rules and skills every team gets
├── teams/
│   ├── payments/            one folder per team
│   │   ├── team.jsonc         members / GitLab groups, the team's repos
│   │   ├── profiles/*.md      the team's profiles
│   │   └── skills/            the team's skills
│   └── search/
├── core/profiles/           built-in generic profiles: general, investigate, feature, review, uat
└── src/                     the opencode plugin and the `loadout` CLI
```

- **One repo for everything.** The code, the shared rules and every team's profiles live together. A change is a merge
  request, and CODEOWNERS makes each team the owner of its own folder.
- **Teams learn from each other.** `loadout browse` lists every team's profiles. `loadout copy payments/investigate` takes a
  copy you can edit. `extends: payments/investigate` follows the original as it changes.
- **Nothing to configure per person.** loadout finds your team from who you are: your git email or your GitLab groups. When
  you work in another team's repo, the repo wins.
- **Updates come with the plugin.** Users load the plugin from the organization's repo, and opencode updates it by itself.
  Code and profiles arrive together.

## How a session gets its profile

1. **Team:** `/loadout team` override → the repo (a team's `repos` globs match the folder or its git remote) → you (your
   pinned team, or the teams your identity belongs to) → `default_team`.
2. **Layers:** `core → shared → team → me (~/.config/loadout/me) → workspace (.loadout/ in the repo)`. A profile with the
   same name in a higher layer is merged on top: lists and rules are appended.
3. **Profile:** the first message is scored against every profile's `signals` (keywords 1 point, regex 2 points). With no
   match, the default profile is used. `#uat` in a message chooses one explicitly.
4. **Apply:** session permissions (opencode v2) hide MCP tools and skills that are not in the profile and add its
   `ask`/`deny` rules. The profile's rules join the system prompt. Subagents inherit all of it.
5. **Tell you:** the first line of the answer names the profile and the reason. `/loadout` shows everything.

More: [docs/how-it-works.md](docs/how-it-works.md)

## Set up for your organization

1. Fork or copy this repo into your organization (GitHub, GitLab, …).
2. Edit `loadout.jsonc`: the organization name and the identity method (`git-email` or `gitlab`).
3. Put company-wide rules in `shared/`, delete `teams/example-*`, and add your teams with
   `loadout team new <name>`.
4. Add `loadout registry check` to the repo's CI and set up a CODEOWNERS entry for each team folder.
5. Ask people to install it from your copy (below).

Details: [docs/organization.md](docs/organization.md)

## Install (for a user)

Requirements: **opencode v2** and **git**. The CLI also needs **Node ≥ 22.18**.

**From npm** (core profiles, your personal layer, and the example teams):

```bash
npm install -g opencode-loadout
loadout init          # adds "opencode-loadout@latest" to opencode's plugins; opencode keeps it updated
loadout doctor
```

**From your organization's copy** (your teams and shared rules):

```bash
git clone <your organization's loadout repo> ~/loadout
cd ~/loadout && npm install && npm link    # puts `loadout` on your PATH
loadout init                               # finds your team, adds the plugin to opencode
loadout doctor
```

Then just run `opencode` in any repo.

## Profiles

```md
---
name: investigate
description: Incident / alert root-cause analysis
priority: 2
signals:
  keywords: [incident, alert, 5xx]
  patterns: ["\\bINC-\\d+", "grafana\\."]
extends: payments/investigate   # optional: start from another team's profile
mcp:                            # omit to leave MCP tools alone
  allow: ["grafana_*", "loki_*"]
  ask: ["jira_create*"]
skills:                         # omit to leave skills alone
  allow: ["runbook", "log-*"]
permissions:                    # opencode v2 permission rules, passed through
  - { action: edit, resource: "*", effect: ask }
---
Write 2-4 hypotheses and check each against evidence before concluding.
```

Reference: [docs/profiles.md](docs/profiles.md)

## Commands

In opencode:

| | |
|---|---|
| `#name` anywhere in a message | switch to that profile (the tag is removed from the message) |
| `/loadout` | you, team, profile, layers |
| `/loadout use <profile>` | switch profile |
| `/loadout team <team>` · `/loadout team-auto` | override the team for this folder · back to automatic |
| `/loadout reload` | reload files after editing |

In the terminal:

| | |
|---|---|
| `loadout init` · `loadout whoami` · `loadout doctor` | set up · who you are and your teams · check everything |
| `loadout which [dir] -p "first message"` | the team and profile a message would get, with scores and permissions |
| `loadout browse [team[/profile]]` | every team's profiles |
| `loadout copy <team>/<profile> [--to <team>] [--extend]` | take a profile into your personal layer or your team |
| `loadout profile new <name> [--me \| --team <t> \| --shared]` | scaffold a profile |
| `loadout team new <name>` · `loadout team use <name>` | new team folder · pin your own team |
| `loadout registry check` | validate the whole repo (for CI) |
| `loadout team add <name> <git-url\|folder>` | an extra team pack outside this repo, e.g. a side project |

## Try it

```bash
cd examples/demo/orders-api
loadout which -p "order-api is throwing 5xx, what happened?"     # example-backend → investigate
loadout which ../storefront -p "does the card match figma?"      # example-frontend → design-qa
loadout browse example-backend/investigate
opencode run "order-api is throwing 5xx, what happened?"          # the demo folder loads the plugin locally
```

## Notes

- **opencode v2 only.** loadout uses the v2 plugin API: session permissions, prompt and context hooks.
- **MCP context.** With opencode v2 Code Mode on (the default), MCP tool schemas do not go into the prompt up front. The gain
  from hiding MCP tools is relevance and safety. Hiding skills does shrink the prompt.
- **Status in the TUI.** For now `/loadout` output arrives as a message in the session, so the model may reply to it briefly.

## Roadmap

- [ ] TUI toast for `/loadout` and profile changes
- [ ] Optional small-model classifier when signals are weak
- [ ] Context intake: a Jira key or an alert link pulls in the issue, MRs or dashboards when the session starts
- [ ] Usage stats per profile and team
- [ ] Cursor / Codex output from the same profiles

## Customizing for yourself

Your own profiles, skills and side-project packs live in `~/.config/loadout`, outside this repo, and are never pushed.
See [docs/customizing.md](docs/customizing.md) for where each kind of change goes, and for an optional pre-push guard.

## Development

```bash
npm install && npm test && npm run typecheck
npm run guard:install      # optional: refuse pushes that add words from .git/info/private-words
```

### Releasing

Releases go to npm from GitHub Actions when a version tag is pushed:

```bash
npm version patch            # or minor / major: runs the tests, bumps package.json, commits and tags
git push --follow-tags       # the release workflow publishes the tag to npm
```

Add a line to `CHANGELOG.md` under "Unreleased" with each change, and move it under the new version before tagging.
The workflow uses npm Trusted Publishing (no npm token in GitHub). opencode users on `opencode-loadout@latest` pick up the
new version by themselves.

MIT
