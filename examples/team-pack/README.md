# <team>

Profiles, skills and MCP servers for the <team> team.

```
team.jsonc                  who is in the team, which repos are the team's
profiles/<name>.md          a core/shared name (investigate, feature, review, uat, general) extends it; a new name adds a profile
skills/<name>/SKILL.md      skills that profiles can allow
mcp.json                    MCP servers: { "servers": { "<name>": <opencode MCP server config> } }
```

Borrow from other teams: `loadout browse`, `loadout copy other-team/investigate --to <team>`, or `extends: other-team/investigate`.
