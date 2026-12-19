import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DEMO, ROOT } from "./helpers.ts"

const run = (args: string[], env: Record<string, string> = {}) =>
  execFileSync(process.execPath, [join(ROOT, "bin", "loadout.mjs"), ...args], { encoding: "utf8", env: { ...process.env, ...env } })

test("which explains the choice", () => {
  const home = mkdtempSync(join(tmpdir(), "loadout-home-"))
  const out = run(["which", join(DEMO, "alpha-orders"), "-p", "order-api is throwing 5xx", "--home", home])
  assert.match(out, /team\s+alpha/)
  assert.match(out, /profile\s+investigate/)
  assert.match(out, /deny\s+edit|ask\s+edit/)
})

test("init --yes creates a home and registers the plugin in opencode config", () => {
  const home = mkdtempSync(join(tmpdir(), "loadout-home-"))
  const xdg = mkdtempSync(join(tmpdir(), "loadout-xdg-"))
  run(["init", "--yes", "--home", home], { XDG_CONFIG_HOME: xdg })
  assert.ok(existsSync(join(home, "config.jsonc")))
  const oc = JSON.parse(readFileSync(join(xdg, "opencode", "opencode.json"), "utf8"))
  assert.deepEqual(oc.plugins, [ROOT])
  run(["team", "add", "alpha", join(DEMO, "teams", "alpha"), "--match", "**/alpha-*", "--home", home])
  assert.match(run(["team", "--home", home]), /alpha/)
})
