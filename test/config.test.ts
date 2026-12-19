import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { globToRegExp, loadConfig, parseJsonc, resolveTeam, teamLocation } from "../src/config.ts"
import { resolveLoadout } from "../src/loadout.ts"
import { DEMO, emptyHome } from "./helpers.ts"

test("jsonc: comments and trailing commas, strings untouched", () => {
  assert.deepEqual(parseJsonc(`{ // c\n "a": "http://x/*y*/", /* b */ "b": [1,2,], }`), { a: "http://x/*y*/", b: [1, 2] })
})

test("globs", () => {
  assert.ok(globToRegExp("**/alpha-*").test("/Users/x/work/alpha-orders"))
  assert.ok(!globToRegExp("**/alpha-*").test("/Users/x/work/alpha-orders/src"))
  assert.ok(globToRegExp("**/alpha-*/**").test("/Users/x/work/alpha-orders/src"))
  assert.ok(globToRegExp("*gitlab.acme.com*payments/*").test("git@gitlab.acme.com:payments/api.git"))
})

test("workspace config is found from any subfolder; relative sources resolve from it", () => {
  const cfg = loadConfig(emptyHome(), join(DEMO, "alpha-orders"))
  assert.equal(cfg.files.length, 1)
  assert.equal(teamLocation("alpha", cfg.teams.alpha).dir, join(DEMO, "teams", "alpha"))
  assert.equal(resolveTeam(cfg, join(DEMO, "alpha-orders")).team, "alpha")
  assert.equal(resolveTeam(cfg, join(DEMO, "beta-storefront", "src")).team, "beta")
  assert.equal(resolveTeam(cfg, DEMO).team, "alpha") // default_team
  assert.equal(resolveTeam(cfg, join(DEMO, "alpha-orders"), "beta").team, "beta") // override
})

test("home config + personal layer merge on top of the team", async () => {
  const home = emptyHome()
  mkdirSync(join(home, "me", "profiles"), { recursive: true })
  writeFileSync(join(home, "me", "profiles", "investigate.md"), "---\nsignals:\n  keywords: [patladı]\n---\nPersonal: keep it short.\n")
  const r = await resolveLoadout({ home, directory: join(DEMO, "alpha-orders") })
  const inv = r.profiles.get("investigate")!
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.layers.map((l) => l.name.split(":")[0]), ["core", "team", "me", "workspace"])
  assert.ok(inv.signals.keywords.includes("incident") && inv.signals.keywords.includes("order-api") && inv.signals.keywords.includes("patladı"))
  assert.match(inv.rules, /hypotheses[\s\S]*runbook[\s\S]*Personal/)
  assert.deepEqual(inv.skills?.allow, ["alpha-log-search", "alpha-runbook"])
})

test("replace: true drops the earlier definition; extends copies another profile", async () => {
  const home = emptyHome()
  mkdirSync(join(home, "me", "profiles"), { recursive: true })
  writeFileSync(join(home, "me", "profiles", "review.md"), "---\nreplace: true\ndescription: mine\n---\nOnly mine.\n")
  writeFileSync(join(home, "me", "profiles", "hotfix.md"), "---\nextends: investigate\ndescription: hotfix\nsignals:\n  keywords: [hotfix]\n---\nShip the smallest fix.\n")
  const r = await resolveLoadout({ home, directory: join(DEMO, "alpha-orders") })
  assert.equal(r.profiles.get("review")!.rules, "Only mine.")
  const hot = r.profiles.get("hotfix")!
  assert.ok(hot.signals.keywords.includes("incident") && hot.signals.keywords.includes("hotfix"))
  assert.match(hot.rules, /hypotheses[\s\S]*smallest fix/)
})
