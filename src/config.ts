// Loadout config: where things live and which team is active.
//
// Config files, merged in this order (later wins per key, teams merged by name):
//   1. <home>/config.jsonc               home = plugin option `home` | $LOADOUT_HOME | ~/.config/loadout
//   2. <ancestor>/.loadout/config.jsonc  every ancestor of the working directory, outermost first
//
// Relative paths in a config file resolve from that file's folder.
import { existsSync, readFileSync } from "node:fs"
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
  /** folder of the config file that defined this team (for relative paths) */
  base?: string
}

export interface LoadoutConfig {
  teams: Record<string, TeamConfig>
  default_team?: string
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

export function loadConfig(home: string, directory?: string): LoadoutConfig {
  const cfg: LoadoutConfig = { teams: {}, files: [] }
  const files = [join(home, "config.jsonc"), ...(directory ? workspaceDirs(directory).map((d) => join(d, "config.jsonc")) : [])]
  for (const file of [...new Set(files)]) {
    if (!existsSync(file)) continue
    let raw: any
    try {
      raw = parseJsonc(readFileSync(file, "utf8"))
    } catch (e) {
      throw new Error(`${file}: ${String(e)}`)
    }
    cfg.files.push(file)
    for (const [name, t] of Object.entries<any>(raw.teams ?? {})) {
      const source = t.source ?? t.path // `path` kept for older configs
      if (!source) continue
      cfg.teams[name] = { ...cfg.teams[name], ...t, source, base: dirname(file) }
    }
    for (const k of ["default_team", "default_profile", "update_interval_hours"] as const) {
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
    if (c === "*" && g[i + 1] === "*") { re += ".*"; i++ }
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

export interface TeamResolution { team?: string; reason: string }

export function resolveTeam(cfg: LoadoutConfig, dir: string, override?: string): TeamResolution {
  if (override && cfg.teams[override]) return { team: override, reason: "chosen with /loadout team" }
  const remote = gitRemote(dir)
  // nearest definition wins: check teams from the last-loaded config first
  for (const [name, t] of Object.entries(cfg.teams).reverse()) {
    for (const m of t.match ?? []) {
      const re = globToRegExp(m)
      if (re.test(dir)) return { team: name, reason: `folder matched ${m}` }
      if (remote && re.test(remote)) return { team: name, reason: `git remote matched ${m}` }
    }
  }
  if (cfg.default_team && cfg.teams[cfg.default_team]) return { team: cfg.default_team, reason: "default_team" }
  return { team: undefined, reason: "no team; core + personal layer only" }
}
