// Team pack sources: a local folder or a git repository.
//
// Git packs are cloned into the cache (~/.cache/loadout/teams/<name>) and kept up to date in the
// background: at most once per `ttl`, `git fetch` + hard reset to the followed ref. The cache folder is
// owned by loadout, so local edits there are discarded; edit the team repo instead.
// If a fetch fails (offline, VPN down) the last working copy keeps being used.
import { execFile } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

const exec = promisify(execFile)

export interface GitSource { url: string; ref?: string }

/** `git+ssh://host/x.git#main`, `https://host/x.git#v1`, `git@host:x.git`, `github:owner/repo#main` */
export function parseGitSource(source: string): GitSource | undefined {
  let s = source.trim()
  if (!s) return undefined
  const hash = s.lastIndexOf("#")
  const ref = hash > 0 ? s.slice(hash + 1) || undefined : undefined
  if (hash > 0) s = s.slice(0, hash)
  if (s.startsWith("git+")) s = s.slice(4)
  const short = s.match(/^(github|gitlab):(.+)$/)
  if (short) s = `https://${short[1]}.com/${short[2]}.git`
  const looksGit = /^(https?|ssh|git|file):\/\//.test(s) || /^[\w.-]+@[\w.-]+:/.test(s) || s.endsWith(".git")
  return looksGit ? { url: s, ref } : undefined
}

export const cacheRoot = () => join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "loadout")
export const teamCacheDir = (team: string) => join(cacheRoot(), "teams", team.replace(/[^\w.-]/g, "_"))

interface Stamp { url: string; ref?: string; fetchedAt: number; commit?: string }
const stampFile = (dir: string) => join(dir, ".git", "loadout.json")
const readStamp = (dir: string): Stamp | undefined => {
  try { return JSON.parse(readFileSync(stampFile(dir), "utf8")) } catch { return undefined }
}

async function git(args: string[], cwd?: string, timeout = 60_000) {
  const { stdout } = await exec("git", args, { cwd, timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })
  return stdout.trim()
}

export interface SyncResult { dir: string; changed: boolean; commit?: string; error?: string }

/** Make sure the pack exists locally; clone on first use. */
export async function ensureGitPack(team: string, src: GitSource): Promise<SyncResult> {
  const dir = teamCacheDir(team)
  const stamp = readStamp(dir)
  if (existsSync(join(dir, ".git")) && stamp?.url === src.url && stamp?.ref === src.ref) return { dir, changed: false, commit: stamp.commit }
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, ".."), { recursive: true })
  try {
    await git(["clone", "--depth", "1", ...(src.ref ? ["--branch", src.ref] : []), src.url, dir])
    const commit = await git(["rev-parse", "HEAD"], dir)
    writeFileSync(stampFile(dir), JSON.stringify({ url: src.url, ref: src.ref, fetchedAt: Date.now(), commit } satisfies Stamp))
    return { dir, changed: true, commit }
  } catch (e: any) {
    return { dir, changed: false, error: `clone failed: ${e?.stderr?.trim?.() || e?.message || e}` }
  }
}

/** Fetch and move to the latest commit of the followed ref, if the last fetch is older than ttlMs. */
export async function refreshGitPack(team: string, src: GitSource, ttlMs: number, force = false): Promise<SyncResult> {
  const dir = teamCacheDir(team)
  const stamp = readStamp(dir)
  // first use, or the config now points at another repo/ref: clone again
  if (!stamp || !existsSync(join(dir, ".git")) || stamp.url !== src.url || stamp.ref !== src.ref) return ensureGitPack(team, src)
  if (!force && Date.now() - stamp.fetchedAt < ttlMs) return { dir, changed: false, commit: stamp.commit }
  try {
    await git(["fetch", "--depth", "1", "origin", src.ref ?? "HEAD"], dir)
    const next = await git(["rev-parse", "FETCH_HEAD"], dir)
    const changed = next !== stamp.commit
    if (changed) await git(["reset", "--hard", "FETCH_HEAD"], dir)
    writeFileSync(stampFile(dir), JSON.stringify({ ...stamp, fetchedAt: Date.now(), commit: next }))
    return { dir, changed, commit: next }
  } catch (e: any) {
    return { dir, changed: false, commit: stamp.commit, error: `fetch failed (using last copy): ${e?.stderr?.trim?.() || e?.message || e}` }
  }
}

export function packInfo(team: string): Stamp | undefined {
  return readStamp(teamCacheDir(team))
}
