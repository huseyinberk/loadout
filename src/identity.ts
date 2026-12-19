// Who is the user, and which teams are they in?
//
//   git-email: `git config user.email` matched against team.jsonc "members" (globs allowed)
//   gitlab:    GitLab API (/user, /groups) with a token from the environment, matched against "gitlab_groups";
//              cached for 24h in ~/.cache/loadout/identity.json, so it works offline after the first lookup.
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { globToRegExp, type TeamConfig } from "./config.ts"
import { cacheRoot } from "./sources.ts"

export interface IdentityConfig {
  method?: "git-email" | "gitlab" | "none"
  gitlab?: { url: string; token_env?: string }
}

export interface Identity {
  method: string
  email?: string
  username?: string
  groups?: string[]
  error?: string
  cached?: boolean
}

export function gitEmail(dir?: string): string | undefined {
  if (process.env.LOADOUT_EMAIL) return process.env.LOADOUT_EMAIL
  try {
    const args = dir ? ["-C", dir, "config", "user.email"] : ["config", "--global", "user.email"]
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim() || undefined
  } catch {
    return undefined
  }
}

const CACHE_MS = 24 * 3600 * 1000
const cacheFile = () => join(cacheRoot(), "identity.json")

async function gitlabIdentity(cfg: NonNullable<IdentityConfig["gitlab"]>): Promise<Identity> {
  const base = cfg.url.replace(/\/+$/, "")
  const tokenEnv = cfg.token_env ?? "GITLAB_TOKEN"
  const key = `${base}|${tokenEnv}`
  try {
    const cached = JSON.parse(readFileSync(cacheFile(), "utf8"))
    if (cached.key === key && Date.now() - cached.at < CACHE_MS) return { ...cached.identity, cached: true }
  } catch { /* no cache */ }

  const token = process.env[tokenEnv]
  if (!token) return { method: "gitlab", error: `$${tokenEnv} is not set` }
  const get = async (path: string) => {
    const res = await fetch(`${base}/api/v4${path}`, { headers: { "PRIVATE-TOKEN": token }, signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`GitLab ${path}: HTTP ${res.status}`)
    return res.json() as Promise<any>
  }
  try {
    const user = await get("/user")
    const groups: string[] = []
    for (let page = 1; page <= 10; page++) {
      const batch: any[] = await get(`/groups?min_access_level=10&per_page=100&page=${page}`)
      groups.push(...batch.map((g) => g.full_path))
      if (batch.length < 100) break
    }
    const identity: Identity = { method: "gitlab", username: user.username, email: user.email ?? user.public_email, groups }
    mkdirSync(cacheRoot(), { recursive: true })
    writeFileSync(cacheFile(), JSON.stringify({ key, at: Date.now(), identity }))
    return identity
  } catch (e) {
    // stale cache is better than nothing when offline
    try {
      const cached = JSON.parse(readFileSync(cacheFile(), "utf8"))
      if (cached.key === key) return { ...cached.identity, cached: true, error: String(e) }
    } catch { /* none */ }
    return { method: "gitlab", error: String(e) }
  }
}

export async function getIdentity(cfg: IdentityConfig | undefined, dir?: string): Promise<Identity> {
  const method = cfg?.method ?? "git-email"
  if (method === "none") return { method }
  if (method === "gitlab" && cfg?.gitlab?.url) {
    const id = await gitlabIdentity(cfg.gitlab)
    return { ...id, email: id.email ?? gitEmail(dir) }
  }
  return { method: "git-email", email: gitEmail(dir) }
}

/** Teams the person belongs to, in team order. */
export function teamsOf(identity: Identity, teams: Record<string, TeamConfig>): string[] {
  const out: string[] = []
  for (const [name, t] of Object.entries(teams)) {
    const byEmail = identity.email && (t.members ?? []).some((m) => globToRegExp(m).test(identity.email!))
    const byUser = identity.username && (t.members ?? []).some((m) => m.replace(/^@/, "").toLowerCase() === identity.username!.toLowerCase())
    const byGroup = (identity.groups ?? []).some((g) =>
      (t.gitlab_groups ?? []).some((tg) => g.toLowerCase() === tg.toLowerCase() || g.toLowerCase().startsWith(tg.toLowerCase() + "/")),
    )
    if (byEmail || byUser || byGroup) out.push(name)
  }
  return out
}

export const identityCacheExists = () => existsSync(cacheFile())
