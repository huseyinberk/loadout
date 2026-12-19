// Loadout config: where things live and which team is active.
//
// Sources, merged in this order (later wins per key, teams merged by name):
//   0. the registry: this repo's loadout.jsonc + teams/<name>/team.jsonc   (registry = package root, or
//      plugin option `registry` / $LOADOUT_REGISTRY)
//   1. <home>/config.jsonc               home = plugin option `home` | $LOADOUT_HOME | ~/.config/loadout
//   2. <ancestor>/.loadout/config.jsonc  every ancestor of the working directory, outermost first
//
// Relative paths in a config file resolve from that file's folder.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, parse, resolve } from "node:path"
import { execFileSync } from "node:child_process"
import { parseGitSource, teamCacheDir, type GitSource } from "./sources.ts"

export interface TeamConfig {
  /** Git URL (`git+ssh://…#main`, `https://…git#v1`, `github:owner/repo`) or a local folder. */
  source: string
  /** Globs matched against the working directory and its git remote URL. */
  match?: string[]
  description?: string
  /** people in the team: emails (globs ok) or GitLab usernames */
  members?: string[]
  /** GitLab groups (full paths) whose members are in the team; subgroups count too */
  gitlab_groups?: string[]
  owners?: string[]
  /** folder of the config file that defined this team (for relative paths) */
  base?: string
  /** "registry" for teams/<name>/ in the registry, "config" for teams added in a config file */
  origin?: "registry" | "config"
}

export interface OrgSettings {
  name?: string
  identity?: import("./identity.ts").IdentityConfig
  default_team?: string | null
  default_profile?: string
}

export interface LoadoutConfig {
  /** registry root folder (has loadout.jsonc, shared/, teams/) */
  registry?: string
  org: OrgSettings
  teams: Record<string, TeamConfig>
  /** the user's own team, pinned in their home config (`"team": "payments"`); skips identity lookup */
  team?: string
  default_team?: string | null
  default_profile?: string
  /** how often team packs are fetched in the background, in hours (default 6) */
  update_interval_hours?: number
  /** config files that were read, in order */
  files: string[]
}

export const expandHome = (p: string) => (p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p)

export function resolveHome(option?: string): string {
  return resolve(expandHome(option ?? process.env.LOADOUT_HOME ?? "~/.config/loadout"))
}

/** JSONC: strip // and /* *\/ comments and trailing commas, keep strings intact. */
export function parseJsonc(text: string): any {
  let out = ""
  let inStr = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      out += c
      if (c === "\\") out += text[++i] ?? ""
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; out += c; continue }
    if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; continue }
    if (c === "/" && text[i + 1] === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i++; continue }
    out += c
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"))
}

/** `.loadout` folders from the filesystem root down to `dir` (outermost first). */
export function workspaceDirs(dir: string): string[] {
  const out: string[] = []
  let cur = resolve(dir)
  const { root } = parse(cur)
  while (true) {
    const d = join(cur, ".loadout")
    if (existsSync(d)) out.unshift(d)
    if (cur === root) break
    cur = dirname(cur)
  }
  return out
}

const readJsonc = (file: string) => {
  try {
    return parseJsonc(readFileSync(file, "utf8"))
  } catch (e) {
    throw new Error(`${file}: ${String(e)}`)
  }
}

/** Registry = a folder with loadout.jsonc, shared/ and teams/<name>/team.jsonc. */
export function loadRegistry(root: string): { org: OrgSettings; teams: Record<string, TeamConfig>; files: string[] } {
  const files: string[] = []
  const orgFile = join(root, "loadout.jsonc")
  const org: OrgSettings = existsSync(orgFile) ? (files.push(orgFile), readJsonc(orgFile)) : {}
  const teams: Record<string, TeamConfig> = {}
  const teamsDir = join(root, "teams")
  if (existsSync(teamsDir)) {
    for (const name of readdirSync(teamsDir).sort()) {
      const dir = join(teamsDir, name)
      if (!statSync(dir).isDirectory()) continue
      const tf = join(dir, "team.jsonc")
      const t: any = existsSync(tf) ? readJsonc(tf) : {}
      teams[name] = {
        source: dir, base: dir, origin: "registry",
        description: t.description, owners: t.owners, members: t.members, gitlab_groups: t.gitlab_groups,
        match: t.repos ?? t.match,
      }
    }
  }
  return { org, teams, files }
}

export function loadConfig(home: string, directory?: string, registry?: string): LoadoutConfig {
  const cfg: LoadoutConfig = { teams: {}, files: [], org: {}, registry }
  if (registry) {
    const reg = loadRegistry(registry)
    cfg.org = reg.org
    cfg.teams = reg.teams
    cfg.files.push(...reg.files)
    if (reg.org.default_team) cfg.default_team = reg.org.default_team
    if (reg.org.default_profile) cfg.default_profile = reg.org.default_profile
  }
  const files = [join(home, "config.jsonc"), ...(directory ? workspaceDirs(directory).map((d) => join(d, "config.jsonc")) : [])]
  for (const file of [...new Set(files)]) {
    if (!existsSync(file)) continue
    const raw: any = readJsonc(file)
    cfg.files.push(file)
    for (const [name, t] of Object.entries<any>(raw.teams ?? {})) {
      const source = t.source ?? t.path // `path` kept for older configs
      if (!source) continue
      cfg.teams[name] = { ...cfg.teams[name], ...t, source, base: dirname(file), origin: "config" }
    }
    for (const k of ["team", "default_team", "default_profile", "update_interval_hours"] as const) {
      if (raw[k] !== undefined) (cfg as any)[k] = raw[k]
    }
  }
  return cfg
}

export type TeamLocation =
  | { kind: "path"; dir: string }
  | { kind: "git"; dir: string; git: GitSource }

export function teamLocation(name: string, t: TeamConfig): TeamLocation {
  const git = parseGitSource(t.source)
  if (git) return { kind: "git", dir: teamCacheDir(name), git }
  const p = expandHome(t.source)
  return { kind: "path", dir: isAbsolute(p) ? p : resolve(t.base ?? process.cwd(), p) }
}

/** Minimal glob → RegExp: `**` any chars, `*` any chars except `/`, `?` one char. */
export function globToRegExp(glob: string): RegExp {
  const g = expandHome(glob)
  let re = ""
  for (let i = 0; i < g.length; i++) {
    const c = g[i]
    if (c === "/" && g.slice(i + 1) === "**") { re += "(/.*)?"; break } // "dir/**" also matches dir itself
    else if (c === "*" && g[i + 1] === "*") { re += ".*"; i++ }
    else if (c === "*") re += "[^/]*"
    else if (c === "?") re += "."
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&")
  }
  return new RegExp(`^${re}$`, "i")
}

export function gitRemote(dir: string): string | undefined {
  try {
    return execFileSync("git", ["-C", dir, "remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim() || undefined
  } catch {
    return undefined
  }
}

const depth = (p: string) => resolve(p).split("/").filter(Boolean).length

/**
 * How deep in `dir`'s path a folder glob anchors, or undefined when it does not match.
 * `X/**` anchors at the deepest ancestor (or dir itself) that matches X; any other glob anchors at dir.
 */
export function anchorDepth(glob: string, dir: string): number | undefined {
  if (!globToRegExp(glob).test(dir)) return undefined
  if (!glob.endsWith("/**")) return depth(dir)
  const head = globToRegExp(glob.slice(0, -3))
  for (let cur = resolve(dir); ; cur = dirname(cur)) {
    if (head.test(cur)) return depth(cur)
    if (cur === dirname(cur)) return 0
  }
}

export interface TeamResolution { team?: string; reason: string }

/**
 * Which team applies here, in order:
 *   1. an explicit override (/loadout team <x>, remembered per folder)
 *   2. the repo: a team whose `repos` globs match the folder or its git remote
 *   3. the person: `team` pinned in the home config, else the first team the identity belongs to
 *   4. default_team
 */
export function resolveTeam(cfg: LoadoutConfig, dir: string, override?: string, myTeams: string[] = []): TeamResolution {
  if (override && cfg.teams[override]) return { team: override, reason: "chosen with /loadout team" }
  const remote = gitRemote(dir)
  // the match anchored deepest in the folder tree wins: `**/orders-api` beats `~/work/**` inside orders-api.
  // On a tie, the later-defined team (personal and workspace configs come after the registry).
  let best: { team: string; glob: string; via: string; weight: number } | undefined
  for (const [name, t] of Object.entries(cfg.teams)) {
    for (const m of t.match ?? []) {
      const weight = anchorDepth(m, dir) ?? (remote && globToRegExp(m).test(remote) ? depth(dir) : undefined)
      if (weight === undefined) continue
      const via = anchorDepth(m, dir) !== undefined ? "folder" : "remote"
      if (!best || weight >= best.weight) best = { team: name, glob: m, via, weight }
    }
  }
  if (best) return { team: best.team, reason: `repo ${best.via} matched ${best.glob}` }
  if (cfg.team && cfg.teams[cfg.team]) return { team: cfg.team, reason: "your team (pinned in config)" }
  const mine = myTeams.filter((t) => cfg.teams[t])
  if (mine.length) return { team: mine[0], reason: `your team${mine.length > 1 ? ` (also in: ${mine.slice(1).join(", ")})` : ""}` }
  if (cfg.default_team && cfg.teams[cfg.default_team]) return { team: cfg.default_team, reason: "default_team" }
  return { team: undefined, reason: "no team; core + shared + personal layers only" }
}
