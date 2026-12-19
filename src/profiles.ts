// Profiles: Markdown files with YAML frontmatter, stacked in layers.
//
//   core  (inside the plugin)  →  team pack  →  me (personal)  →  project (.loadout/)
//
// A profile with the same name in a later layer is merged into the earlier one:
// lists are appended (deduped), scalars replaced, rule text appended. Set `replace: true`
// to drop the earlier definition instead. `extends: <name>` starts from another profile.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { basename, join } from "node:path"
import { parse as parseYaml } from "yaml"

export interface PermissionRule { action: string; resource: string; effect: "allow" | "deny" | "ask" }

export interface Profile {
  name: string
  description: string
  extends?: string
  replace?: boolean
  priority: number
  signals: { keywords: string[]; patterns: string[] }
  /** undefined = do not restrict that category */
  mcp?: { allow: string[]; ask: string[]; deny: string[] }
  skills?: { allow: string[]; deny: string[] }
  permissions: PermissionRule[]
  rules: string
  /** where each layer of this profile came from, for /loadout */
  sources: string[]
}

export interface Layer { name: string; dir: string }

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v == null ? [] : [String(v)])
const uniq = <T>(xs: T[]) => [...new Set(xs)]

export function parseProfile(file: string, layer: string): Profile {
  const text = readFileSync(file, "utf8")
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  const fm: any = m ? parseYaml(m[1]) ?? {} : {}
  const body = (m ? m[2] : text).trim()
  return {
    name: String(fm.name ?? basename(file, ".md")),
    description: String(fm.description ?? ""),
    extends: fm.extends,
    replace: fm.replace === true,
    priority: Number(fm.priority ?? 0),
    signals: { keywords: arr(fm.signals?.keywords), patterns: arr(fm.signals?.patterns) },
    mcp: fm.mcp ? { allow: arr(fm.mcp.allow), ask: arr(fm.mcp.ask), deny: arr(fm.mcp.deny) } : undefined,
    skills: fm.skills ? { allow: arr(fm.skills.allow), deny: arr(fm.skills.deny) } : undefined,
    permissions: Array.isArray(fm.permissions) ? fm.permissions : [],
    rules: body,
    sources: [`${layer}:${file}`],
  }
}

function merge(base: Profile, over: Profile): Profile {
  if (over.replace) return over
  const mergeLists = <K extends string>(a?: Record<K, string[]>, b?: Record<K, string[]>) => {
    if (!a) return b
    if (!b) return a
    const out = { ...a }
    for (const k of Object.keys(b) as K[]) out[k] = uniq([...(a[k] ?? []), ...b[k]])
    return out
  }
  return {
    name: base.name,
    description: over.description || base.description,
    extends: over.extends ?? base.extends,
    priority: over.priority || base.priority,
    signals: {
      keywords: uniq([...base.signals.keywords, ...over.signals.keywords]),
      patterns: uniq([...base.signals.patterns, ...over.signals.patterns]),
    },
    mcp: mergeLists(base.mcp, over.mcp) as Profile["mcp"],
    skills: mergeLists(base.skills, over.skills) as Profile["skills"],
    permissions: [...base.permissions, ...over.permissions],
    rules: joinRules(base.rules, over.rules),
    sources: [...base.sources, ...over.sources],
  }
}

/** Append rule text, skipping paragraphs that are already there (e.g. core rules reached twice via extends). */
function joinRules(a: string, b: string): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const para of [a, b].join("\n\n").split(/\n\s*\n/)) {
    const t = para.trim()
    if (t && !seen.has(t)) { seen.add(t); out.push(t) }
  }
  return out.join("\n\n")
}

export interface LoadResult { profiles: Map<string, Profile>; errors: string[] }

/** Resolves `extends: <team>/<profile>` to another team's effective profile. */
export type ProfileLookup = (ref: string) => Profile | undefined

export function loadProfiles(layers: Layer[], lookup?: ProfileLookup): LoadResult {
  const profiles = new Map<string, Profile>()
  const errors: string[] = []
  for (const layer of layers) {
    const dir = join(layer.dir, "profiles")
    if (!existsSync(dir)) continue
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".md") && !/^readme\.md$/i.test(f)).sort()) {
      try {
        const p = parseProfile(join(dir, f), layer.name)
        const prev = profiles.get(p.name)
        profiles.set(p.name, prev ? merge(prev, p) : p)
      } catch (e) {
        errors.push(`${layer.name}/${f}: ${String(e)}`)
      }
    }
  }
  // resolve `extends` (one level deep is enough; chains resolve in order)
  const resolved = new Map<string, Profile>()
  const resolve = (name: string, seen: string[] = []): Profile | undefined => {
    if (resolved.has(name)) return resolved.get(name)
    const p = profiles.get(name)
    if (!p) return undefined
    if (!p.extends || seen.includes(name)) { resolved.set(name, p); return p }
    const parent = p.extends.includes("/") ? lookup?.(p.extends) : resolve(p.extends, [...seen, name])
    if (!parent) errors.push(`${name}: extends '${p.extends}' not found`)
    const out = parent ? { ...merge(parent, { ...p, replace: false }), name: p.name, description: p.description || parent.description } : p
    resolved.set(name, out)
    return out
  }
  for (const name of profiles.keys()) resolve(name)
  return { profiles: resolved, errors }
}

export interface SkillFile { name: string; description: string; path: string; content: string; layer: string }

/** Skills shipped inside layers: <layer>/skills/<name>/SKILL.md */
export function loadLayerSkills(layers: Layer[]): SkillFile[] {
  const out = new Map<string, SkillFile>()
  for (const layer of layers) {
    const dir = join(layer.dir, "skills")
    if (!existsSync(dir)) continue
    for (const d of readdirSync(dir)) {
      const file = join(dir, d, "SKILL.md")
      if (!existsSync(file)) continue
      const text = readFileSync(file, "utf8")
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
      const fm: any = m ? parseYaml(m[1]) ?? {} : {}
      const name = String(fm.name ?? d)
      out.set(name, { name, description: String(fm.description ?? ""), path: file, content: text, layer: layer.name })
    }
  }
  return [...out.values()]
}

/** MCP servers shipped inside layers: <layer>/mcp.json → { "servers": { name: config } } */
export function loadLayerMcp(layers: Layer[]): Record<string, any> {
  const out: Record<string, any> = {}
  for (const layer of layers) {
    const file = join(layer.dir, "mcp.json")
    if (!existsSync(file)) continue
    Object.assign(out, JSON.parse(readFileSync(file, "utf8")).servers ?? {})
  }
  return out
}
