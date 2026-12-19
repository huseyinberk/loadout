# Running loadout for an organization

## 1. Make it yours

Fork or copy this repo into your organization (e.g. GitLab `platform/loadout`). Keep the upstream remote, so code updates
can be merged later:

```bash
git clone https://github.com/<upstream>/loadout.git && cd loadout
git remote rename origin upstream
git remote add origin git@gitlab.example.com:platform/loadout.git
git push -u origin main
```

Pull upstream changes later with `git fetch upstream && git merge upstream/main`. Your changes stay in `loadout.jsonc`,
`shared/` and `teams/`, so merges seldom conflict.

## 2. `loadout.jsonc`

```jsonc
{
  "name": "Example Co",
  "identity": { "method": "gitlab", "gitlab": { "url": "https://gitlab.example.com", "token_env": "GITLAB_TOKEN" } },
  "default_team": null,
  "default_profile": "general"
}
```

**identity.method** decides how loadout finds the team of the person running it:

| Method | How | Notes |
|---|---|---|
| `git-email` (default) | `git config user.email` matched against `members` in each `team.jsonc` (globs like `*@payments.example.com` work) | offline, nothing to set up; teams have to list their people |
| `gitlab` | GitLab API `/user` and `/groups` with a token from `$GITLAB_TOKEN` (`read_api` scope), matched against `gitlab_groups`. Subgroups count | membership stays in GitLab; cached for 24h, and the last result is kept when offline |
| `none` | only repos and pinned teams decide | |

Run `loadout whoami` to see what loadout finds for you.

## 3. Teams

```bash
loadout team new payments --description "Payments team"
```
creates `teams/payments/` from the template:

```jsonc
// teams/payments/team.jsonc
{
  "description": "Payments team",
  "owners": ["@payments-leads"],
  "members": ["*@payments.example.com", "ali.veli@example.com"],
  "gitlab_groups": ["example/payments"],
  "repos": ["*gitlab.example.com*payments/*", "~/work/payments-*/**"]
}
```

- `repos` decides the team **inside its repos** for everyone, even people from other teams. Globs are checked against the
  folder path and the `origin` remote URL.
- `members` and `gitlab_groups` decide **your** team everywhere else.

## 4. Shared layer

`shared/profiles/*.md` and `shared/skills/` apply to every team. Use them for company-wide rules, e.g. adding
"flag secrets in diffs as blockers" to `review`, and for skills everyone needs.

## 5. CI and ownership

```yaml
# .gitlab-ci.yml
loadout-check:
  image: node:24
  script:
    - npm ci
    - npx loadout registry check
```

`registry check` validates `loadout.jsonc`, every profile (frontmatter, regexes, `extends` targets) and the team files, and
reports repo globs claimed by two teams and people listed in two teams.

```
# CODEOWNERS
/shared/            @platform-team
/teams/payments/    @payments-leads
/teams/search/      @search-leads
/src/  /core/       @platform-team
```

## 6. Rolling it out

Users clone your copy and run `loadout init`, or add it to opencode themselves:

```jsonc
{ "plugins": ["git+ssh://git@gitlab.example.com/platform/loadout.git#main"] }
```

When the plugin follows a branch like this, opencode checks for updates at startup and every 24 hours. New profiles reach
everyone without them doing anything. To release on purpose, follow a tag or a release branch instead of `main`.
