# <team> loadout pack

Profiles, skills and MCP servers for the <team> team. Whatever is in this repo is what the team gets:
loadout clones it on first use and pulls new commits in the background.

```
profiles/<name>.md          a profile; same name as a core profile (investigate, feature, review, uat, general) extends it
skills/<name>/SKILL.md      skills that profiles can allow
mcp.json                    MCP servers: { "servers": { "<name>": <opencode MCP server config> } }
```

Use it:
```bash
loadout team add <team> <this repo's git URL>#main --match '~/work/<team>-*/**'
```

Profile reference: https://github.com/huseyinberk/loadout/blob/main/docs/profiles.md
