import { test } from "node:test"
import assert from "node:assert/strict"
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { globToRegExp, loadConfig, parseJsonc, resolveTeam } from "../src/config.ts"
import { teamsOf } from "../src/identity.ts"
import { resolveLoadout } from "../src/loadout.ts"
import { DEMO, ROOT, at, emptyHome, NOBODY } from "./helpers.ts"

test("jsonc: comments and trailing commas, strings untouched", () => {
  assert.deepEqual(parseJsonc(`{ // c\n "a": "http://x/*y*/", /* b */ "b": [1,2,], }`), { a: "http://x/*y*/", b: [1, 2] })
})

test("globs", () => {
  assert.ok(globToRegExp("**/orders-*").test("/Users/x/work/orders-api"))
  assert.ok(!globToRegExp("**/orders-*").test("/Users/x/work/orders-api/src"))
  assert.ok(globToRegExp("**/orders-*/**").test("/Users/x/work/orders-api/src"))
  assert.ok(globToRegExp("/Users/x/gelisim/**").test("/Users/x/gelisim"))
  assert.ok(!globToRegExp("/Users/x/gelisim/**").test("/Users/x/gelisim-old"))
  assert.ok(globToRegExp("*gitlab.acme.com*payments/*").test("git@gitlab.acme.com:payments/api.git"))
  assert.ok(globToRegExp("*@payments.acme.com").test("ali@payments.acme.com"))
})

test("registry: teams come from teams/<name>/team.jsonc", () => {
  const cfg = loadConfig(emptyHome(), undefined, ROOT)
  assert.deepEqual(Object.keys(cfg.teams), ["example-backend", "example-frontend"])
  assert.equal(cfg.org.name, "Example Co")
  assert.deepEqual(cfg.teams["example-backend"].gitlab_groups, ["example/backend"])
})

test("team order: override > repo > pinned > identity > default", () => {
  const cfg = loadConfig(emptyHome(), undefined, ROOT)
  const backendRepo = join(DEMO, "orders-api")
  const elsewhere = mkdtempSync(join(tmpdir(), "loadout-work-"))
  assert.equal(resolveTeam(cfg, backendRepo, "example-frontend").team, "example-frontend")
  assert.equal(resolveTeam(cfg, backendRepo, undefined, ["example-frontend"]).team, "example-backend") // repo beats person
  assert.equal(resolveTeam(cfg, elsewhere, undefined, ["example-frontend"]).team, "example-frontend")
  assert.equal(resolveTeam({ ...cfg, team: "example-backend" }, elsewhere, undefined, ["example-frontend"]).team, "example-backend")
  assert.equal(resolveTeam(cfg, elsewhere).team, undefined)
  assert.equal(resolveTeam({ ...cfg, default_team: "example-backend" }, elsewhere).team, "example-backend")
})

test("identity: email globs, GitLab usernames and groups (with subgroups)", () => {
  const cfg = loadConfig(emptyHome(), undefined, ROOT)
  assert.deepEqual(teamsOf({ method: "git-email", email: "Carol@Example.com" }, cfg.teams), ["example-frontend"])
  assert.deepEqual(teamsOf({ method: "gitlab", groups: ["example/backend/oncall"] }, cfg.teams), ["example-backend"])
  assert.deepEqual(teamsOf({ method: "gitlab", groups: ["example/backend-old"] }, cfg.teams), [])
  assert.deepEqual(teamsOf({ method: "git-email", email: "nobody@else.com" }, cfg.teams), [])
})

test("layers: core → shared → team → me; shared rules reach every team", async () => {
  const home = emptyHome()
  mkdirSync(join(home, "me", "profiles"), { recursive: true })
  writeFileSync(join(home, "me", "profiles", "investigate.md"), "---\nsignals:\n  keywords: [patladı]\n---\nPersonal: keep it short.\n")
  const r = await at("orders-api", { home })
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.layers.map((l) => l.name), ["core", "shared", "team:example-backend", "me"])
  const inv = r.profiles.get("investigate")!
  assert.ok(["incident", "order-api", "patladı"].every((k) => inv.signals.keywords.includes(k)))
  assert.match(inv.rules, /hypotheses[\s\S]*runbook[\s\S]*Personal/)
  assert.match(r.profiles.get("review")!.rules, /Company rule/)
  assert.match((await at("storefront")).profiles.get("review")!.rules, /Company rule/)
})

test("extends <team>/<profile> borrows another team's profile; replace: true drops lower layers", async () => {
  const reg = mkdtempSync(join(tmpdir(), "loadout-reg-"))
  cpSync(join(ROOT, "teams"), join(reg, "teams"), { recursive: true })
  cpSync(join(ROOT, "shared"), join(reg, "shared"), { recursive: true })
  mkdirSync(join(reg, "teams", "payments", "profiles"), { recursive: true })
  writeFileSync(join(reg, "teams", "payments", "team.jsonc"), `{ "description": "Payments", "members": ["pat@example.com"] }`)
  writeFileSync(join(reg, "teams", "payments", "profiles", "investigate.md"), "---\nextends: example-backend/investigate\nsignals:\n  keywords: [refund]\n---\nPayments: check the ledger.\n")
  writeFileSync(join(reg, "teams", "payments", "profiles", "review.md"), "---\nreplace: true\ndescription: ours\n---\nOnly ours.\n")
  const r = await resolveLoadout({ home: emptyHome(), registry: reg, directory: mkdtempSync(join(tmpdir(), "w-")), identity: { method: "git-email", email: "pat@example.com" } })
  assert.equal(r.team, "payments")
  assert.deepEqual(r.errors, [])
  const inv = r.profiles.get("investigate")!
  assert.ok(inv.signals.keywords.includes("order-api") && inv.signals.keywords.includes("refund"))
  assert.deepEqual(inv.skills?.allow, ["log-search", "runbook"])
  assert.equal(inv.rules.match(/Write 2-4 hypotheses/g)?.length, 1) // core text not duplicated
  assert.match(inv.rules, /runbook[\s\S]*ledger/)
  assert.equal(r.profiles.get("review")!.rules, "Only ours.")
})

test("personal config can still add a team pack outside the registry", async () => {
  const home = emptyHome()
  writeFileSync(join(home, "config.jsonc"), JSON.stringify({ teams: { side: { source: join(ROOT, "teams", "example-frontend"), match: ["**/side-*"] } } }))
  const dir = join(mkdtempSync(join(tmpdir(), "w-")), "side-project")
  mkdirSync(dir)
  const r = await resolveLoadout({ home, registry: ROOT, directory: dir, identity: NOBODY })
  assert.equal(r.team, "side")
  assert.ok(r.profiles.has("design-qa"))
})

test("the most specific repo glob wins over a broad personal one", async () => {
  const home = emptyHome()
  writeFileSync(join(home, "config.jsonc"), JSON.stringify({ teams: { home: { source: join(ROOT, "teams", "example-frontend"), match: ["/**"] } } }))
  const r = await resolveLoadout({ home, registry: ROOT, directory: join(DEMO, "orders-api"), identity: NOBODY })
  assert.equal(r.team, "example-backend")
  const r2 = await resolveLoadout({ home, registry: ROOT, directory: mkdtempSync(join(tmpdir(), "w-")), identity: NOBODY })
  assert.equal(r2.team, "home")
})

test("anchor depth: deeper matches win", async () => {
  const { anchorDepth } = await import("../src/config.ts")
  const dir = "/Users/x/Documents/projects/loadout/examples/demo/orders-api/src"
  assert.equal(anchorDepth("/Users/x/Documents/projects/**", dir), 4)
  assert.equal(anchorDepth("**/orders-*/**", dir), 8)
  assert.equal(anchorDepth("**/orders-*", dir), undefined)
  assert.equal(anchorDepth("**/src", dir), 9)
})
