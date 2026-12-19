# Team packs

A team pack is a git repo or a folder. Whatever it contains is what the team gets:

```
profiles/<name>.md          profiles; a core name (investigate, feature, review, uat, general) extends the core one
skills/<name>/SKILL.md      skills the profiles can allow (registered in opencode when the team is active)
mcp.json                    { "servers": { "<name>": <opencode MCP server config> } }
README.md                   for humans
```

Start one from the template:

```bash
loadout pack init ./payments-loadout-pack
cd payments-loadout-pack && git init && git add . && git commit -m "loadout pack"
git remote add origin git@gitlab.example.com:payments/loadout-pack.git && git push -u origin main
```

## Using it

```bash
loadout team add payments git+ssh://git@gitlab.example.com/payments/loadout-pack.git#main \
  --match '~/work/payments-*/**,*gitlab.example.com*payments/*'
```

Accepted sources:

| Source | Example |
|---|---|
| ssh | `git+ssh://git@gitlab.example.com/team/pack.git#main`, `git@gitlab.example.com:team/pack.git` |
| https | `https://gitlab.example.com/team/pack.git#v1.2.0` |
| shorthand | `github:owner/repo#main`, `gitlab:group/repo` |
| local folder | `~/packs/payments`, `../teams/payments` (relative to the config file) |

`#ref` is a branch or a tag. To roll out on purpose, follow a release branch or move a tag. Clones use your normal git
credentials (ssh agent, credential helper) and never prompt.

## Updates

- The pack is cloned into `~/.cache/loadout/teams/<team>` the first time the team becomes active.
- After that, every opencode session for that team checks it in the background, at most once per `update_interval_hours`
  (default 6). New commits are reset into the cache and profiles reload. You don't restart anything.
- `loadout sync` or `/loadout sync` fetches right away.
- If the remote can't be reached (offline, VPN), the last copy stays in use. `loadout doctor` shows when each pack was
  last fetched.
- The cache belongs to loadout, and local edits there are thrown away. Change the repo instead.

## Matching

`match` globs are checked against the working folder **and** the git remote URL of that folder (`origin`):

- `**` matches anything, including `/`
- `*` matches anything except `/`
- `~` is your home folder

Example: `"~/work/payments-*/**"` covers every repo under `~/work/payments-…`, and `"*gitlab.example.com*payments/*"` covers any
clone of a repo in the `payments` group, wherever it lives.

If no team matches, `default_team` is used. If that isn't set either, only core and your personal layer apply.

## Suggested team workflow

- One pack per team. Changes go through merge requests, the same way as code.
- Keep profile rules short and concrete: commands to run, where logs live, what never to do.
- Ship team-specific skills in the pack, so everyone in the team uses the same version.
- Put secrets in environment variables (`{env:NAME}` in `mcp.json`). Never commit them.
