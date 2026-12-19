# Customizing loadout for yourself

The rule: **this repo holds only what is useful to everyone.** Your own profiles, your company's teams and anything
private live outside it, in places git never pushes to this repo.

## Where things go

| You want to… | Put it in | Goes to this repo? |
|---|---|---|
| Add to a profile for yourself (extra keywords, your own rules) | `~/.config/loadout/me/profiles/<name>.md` | never (outside the repo) |
| A profile only you use | `~/.config/loadout/me/profiles/<new>.md` | never |
| Your own skills | `~/.config/loadout/me/skills/<name>/SKILL.md` | never |
| Profiles for your side projects, by folder | a team folder under `~/.config/loadout/teams/<name>/`, registered in `~/.config/loadout/config.jsonc` with `match` globs | never |
| Rules for one repo | `<that repo>/.loadout/profiles/` (commit it there, or keep it local with `.git/info/exclude`) | never |
| Your company's teams and shared rules | your organization's copy of this repo (e.g. on GitLab), see [organization.md](organization.md) | never |
| A fix or feature everyone can use | this repo: code, `core/`, docs, the example teams | yes, via a PR |

`~/.config/loadout` is your personal home (`--home` or `$LOADOUT_HOME` moves it). To back it up or share it between your
machines, make it a private git repo of its own.

### A personal team pack

```jsonc
// ~/.config/loadout/config.jsonc
{
  "teams": {
    "home": {
      "source": "teams/home",                       // relative to ~/.config/loadout
      "description": "My side projects",
      "match": ["~/projects/**", "~/notes/**"]     // folders where this pack applies
    }
  }
}
```

Folders under a `match` glob get the `home` team. A team in the registry whose `repos` glob matches the folder more
specifically still wins. Check with `loadout which <folder>`.

### Keep a repo's `.loadout/` to yourself

```bash
echo ".loadout/" >> .git/info/exclude
```

## A guard for contributors

If you also work on this repo, install the pre-push guard once:

```bash
npm run guard:install
```

Then list words that must never be pushed in `.git/info/private-words`, one per line: your company's name, internal
hosts, team and colleague names. The file lives inside `.git`, so it is never committed. A push whose new commits add
one of these words, in a file or in a commit message, is refused, and the guard prints where it found it.
