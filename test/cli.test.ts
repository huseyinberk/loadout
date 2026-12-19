import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DEMO, ROOT } from "./helpers.ts"

const run = (args: string[], env: Record<string, string> = {}) =>
  execFileSync(process.execPath, [join(ROOT, "bin", "loadout.mjs"), ...args], {
    encoding: "utf8",
    env: { ...process.env, XDG_CACHE_HOME: mkdtempSync(join(tmpdir(), "c-")), ...env },
  })
const home = () => mkdtempSync(join(tmpdir(), "loadout-home-"))

test("which explains the choice", () => {
  const out = run(["which", join(DEMO, "orders-api"), "-p", "order-api is throwing 5xx", "--home", home(), "--email", "x@y.z"])
  assert.match(out, /team\s+example-backend \(repo folder matched/)
  assert.match(out, /profile\s+investigate/)
  assert.match(out, /allow skill runbook/)
})

test("the person decides the team outside team repos", () => {
  const out = run(["which", mkdtempSync(join(tmpdir(), "w-")), "--home", home(), "--email", "carol@example.com"])
  assert.match(out, /team\s+example-frontend \(your team\)/)
})

test("browse and copy", () => {
  assert.match(run(["browse", "--home", home()]), /example-frontend[\s\S]*profiles: feature, design-qa/)
  assert.match(run(["browse", "example-backend/investigate", "--home", home()]), /skills:\s+log-search, runbook/)
  const h = home()
  run(["copy", "example-frontend/design-qa", "--home", h])
  assert.match(readFileSync(join(h, "me", "profiles", "design-qa.md"), "utf8"), /Figma/)
  run(["copy", "example-backend/investigate", "--home", h, "--extend", "--as", "oncall"])
  assert.match(readFileSync(join(h, "me", "profiles", "oncall.md"), "utf8"), /extends: example-backend\/investigate/)
})

test("registry check passes on this repo", () => {
  assert.match(run(["registry", "check"]), /all good/)
})

test("init --yes pins nothing, creates the personal layer and registers the plugin", () => {
  const h = home()
  const xdg = mkdtempSync(join(tmpdir(), "loadout-xdg-"))
  const out = run(["init", "--yes", "--home", h, "--email", "carol@example.com"], { XDG_CONFIG_HOME: xdg })
  assert.match(out, /team example-frontend/)
  assert.ok(existsSync(join(h, "me", "profiles")))
  const oc = JSON.parse(readFileSync(join(xdg, "opencode", "opencode.json"), "utf8"))
  assert.deepEqual(oc.plugins, [ROOT])
})

test("init edits a plain JSON config with URLs in it", () => {
  const xdg = mkdtempSync(join(tmpdir(), "loadout-xdg-"))
  mkdirSync(join(xdg, "opencode"))
  writeFileSync(join(xdg, "opencode", "opencode.json"), JSON.stringify({ mcp: {}, $schema: "https://opencode.ai/config.json" }))
  run(["init", "--yes", "--home", home()], { XDG_CONFIG_HOME: xdg })
  assert.deepEqual(JSON.parse(readFileSync(join(xdg, "opencode", "opencode.json"), "utf8")).plugins, [ROOT])
})
