import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseGitSource, ensureGitPack, refreshGitPack, teamCacheDir } from "../src/sources.ts"
import { resolveLoadout } from "../src/loadout.ts"

test("git source parsing", () => {
  assert.deepEqual(parseGitSource("git+ssh://git@gitlab.x.com/team/pack.git#main"), { url: "ssh://git@gitlab.x.com/team/pack.git", ref: "main" })
  assert.deepEqual(parseGitSource("git@gitlab.x.com:team/pack.git"), { url: "git@gitlab.x.com:team/pack.git", ref: undefined })
  assert.deepEqual(parseGitSource("github:acme/pack#v1"), { url: "https://github.com/acme/pack.git", ref: "v1" })
  assert.equal(parseGitSource("../teams/alpha"), undefined)
  assert.equal(parseGitSource("~/packs/alpha"), undefined)
})

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()

test("clone on first use, pull new commits on refresh, keep last copy when offline", async () => {
  process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), "loadout-cache-"))
  const origin = mkdtempSync(join(tmpdir(), "loadout-origin-"))
  sh(origin, "init", "-q", "-b", "main")
  sh(origin, "config", "user.email", "t@t"); sh(origin, "config", "user.name", "t")
  mkdirSync(join(origin, "profiles"))
  writeFileSync(join(origin, "profiles", "oncall.md"), "---\ndescription: v1\n---\nv1\n")
  sh(origin, "add", "."); sh(origin, "commit", "-qm", "v1")
  const src = { url: `file://${origin}`, ref: "main" }

  const first = await ensureGitPack("payments", src)
  assert.equal(first.error, undefined)
  assert.ok(first.changed)
  assert.match(readFileSync(join(teamCacheDir("payments"), "profiles", "oncall.md"), "utf8"), /v1/)

  writeFileSync(join(origin, "profiles", "oncall.md"), "---\ndescription: v2\n---\nv2\n")
  sh(origin, "commit", "-qam", "v2")
  assert.equal((await refreshGitPack("payments", src, 60_000)).changed, false) // within ttl: no fetch
  const r = await refreshGitPack("payments", src, 0)
  assert.ok(r.changed)
  assert.match(readFileSync(join(teamCacheDir("payments"), "profiles", "oncall.md"), "utf8"), /v2/)

  renameSync(origin, origin + "-gone") // remote unreachable
  const offline = await refreshGitPack("payments", src, 0)
  assert.ok(offline.error)
  assert.equal(offline.changed, false) // the last copy is still there
  assert.match(readFileSync(join(teamCacheDir("payments"), "profiles", "oncall.md"), "utf8"), /v2/)

  // end to end: a home config pointing at the git pack
  renameSync(origin + "-gone", origin)
  const home = mkdtempSync(join(tmpdir(), "loadout-home-"))
  writeFileSync(join(home, "config.jsonc"), JSON.stringify({ teams: { payments: { source: `file://${origin}#main` } }, default_team: "payments" }))
  const work = mkdtempSync(join(tmpdir(), "loadout-work-"))
  const resolved = await resolveLoadout({ home, directory: work })
  assert.equal(resolved.team, "payments")
  assert.equal(resolved.profiles.get("oncall")?.description, "v2")
})
