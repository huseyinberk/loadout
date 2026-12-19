# How it works

loadout is an opencode v2 server plugin (`src/plugin.ts`) with a CLI (`src/cli.ts`) on top of the same core
(`src/loadout.ts`).

## On plugin load (per working folder)

1. Read the registry (this repo: `loadout.jsonc`, `teams/*/team.jsonc`), then `~/.config/loadout/config.jsonc`, then every
   `.loadout/config.jsonc` from the filesystem root down to the folder.
2. Find out who the user is (`src/identity.ts`: git email, or GitLab user and groups, cached).
3. Pick the team: `/loadout team` override → a team whose `repos` match the folder or its git remote → the pinned team or the
   identity's team → `default_team`.
4. If the team is an external git pack (added with `loadout team add`) and isn't cached yet, clone it. A refresh then starts
   in the background.
5. Build the layers `core → shared → team → me → workspace` and load the profiles (resolving `extends`, including
   `team/profile`), skills and `mcp.json` files.
6. Register the layer skills (`ctx.skill.transform`) and MCP servers (`ctx.mcp.transform`).

## On each prompt (`session.hook("prompt")`)

On the first prompt of a session, after a `#tag`, or when a default-profile session receives a real signal:

- select the profile (`src/select.ts`)
- build the permission rules: deny `<server>_*` for every MCP server, then the profile's allow/ask/deny, then deny `skill *`
  and allow the profile's skills, then the profile's raw permissions
- `ctx.session.update({ sessionID, permissions })`. In opencode, session rules are evaluated after agent rules and
  inherited by child sessions.

## On each model call (`session.hook("context")`)

Append a `<loadout profile=… team=…>` block with the profile description and rules. The first call after a change also
asks the model to start its answer with `🎒 <profile> (<reason>)`. Subagent sessions get the parent's block.

## What was measured (opencode v2.4.3)

- Denied skills are removed from the system prompt.
- MCP tools are behind Code Mode by default: the catalog shows `server (N tools, none shown)` and the model looks tools up
  with `search`. Denied tools are left out of the catalog and the search results.
- When permissions change mid-session, the system prompt isn't rewritten (opencode keeps the prompt cache). opencode
  announces the change to the model at the next step.
