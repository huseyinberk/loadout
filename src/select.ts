// Picks a profile from the user's prompt. Pure functions, easy to test.
import type { PermissionRule, Profile } from "./profiles.ts"

export interface Selection {
  profile: string
  reason: string
  score: number
  explicit: boolean
  /** prompt text with the `#profile` tag removed */
  text: string
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const lower = (s: string) => s.toLowerCase()

export function findTag(text: string, profiles: Map<string, Profile>): { name: string; text: string } | undefined {
  const re = /(^|\s)#([A-Za-z0-9][\w-]*)/g
  for (const m of text.matchAll(re)) {
    const name = m[2].toLowerCase()
    if (profiles.has(name)) {
      const cleaned = (text.slice(0, m.index) + m[1] + text.slice(m.index! + m[0].length)).replace(/\s{2,}/g, " ").trim()
      return { name, text: cleaned }
    }
  }
  return undefined
}

export function score(text: string, p: Profile): { score: number; hits: string[] } {
  const t = lower(text)
  const hits: string[] = []
  let s = 0
  for (const kw of p.signals.keywords) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escape(lower(kw))}([^\\p{L}\\p{N}]|$)`, "u")
    if (re.test(t)) { s += 1; hits.push(kw) }
  }
  for (const pat of p.signals.patterns) {
    try {
      if (new RegExp(pat, "iu").test(text)) { s += 2; hits.push(`/${pat}/`) }
    } catch { /* bad user regex: ignore */ }
  }
  return { score: s, hits }
}

export function selectProfile(text: string, profiles: Map<string, Profile>, defaultProfile: string): Selection {
  const tag = findTag(text, profiles)
  if (tag) return { profile: tag.name, reason: `#${tag.name} tag`, score: Infinity, explicit: true, text: tag.text }
  let best: { p: Profile; score: number; hits: string[] } | undefined
  for (const p of profiles.values()) {
    const r = score(text, p)
    if (r.score === 0) continue
    if (!best || r.score > best.score || (r.score === best.score && p.priority > best.p.priority)) best = { p, ...r }
  }
  if (best) return { profile: best.p.name, reason: `signals: ${best.hits.slice(0, 3).join(", ")}`, score: best.score, explicit: false, text }
  const fallback = profiles.has(defaultProfile) ? defaultProfile : [...profiles.keys()][0]
  return { profile: fallback, reason: "no signal, default", score: 0, explicit: false, text }
}

/** opencode normalizes MCP server names: anything outside [A-Za-z0-9_-] becomes `_`. */
export const normalizeServer = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, "_")

/** Session permission rules for a profile. Later rules win in opencode, so deny-all comes first. */
export function permissionRules(p: Profile, mcpServers: string[]): PermissionRule[] {
  const rules: PermissionRule[] = []
  if (p.mcp) {
    for (const s of mcpServers) rules.push({ action: `${normalizeServer(s)}_*`, resource: "*", effect: "deny" })
    for (const a of p.mcp.allow) rules.push({ action: a, resource: "*", effect: "allow" })
    for (const a of p.mcp.ask) rules.push({ action: a, resource: "*", effect: "ask" })
    for (const a of p.mcp.deny) rules.push({ action: a, resource: "*", effect: "deny" })
  }
  if (p.skills) {
    rules.push({ action: "skill", resource: "*", effect: "deny" })
    for (const s of p.skills.allow) rules.push({ action: "skill", resource: s, effect: "allow" })
    for (const s of p.skills.deny) rules.push({ action: "skill", resource: s, effect: "deny" })
  }
  rules.push(...p.permissions)
  return rules
}
