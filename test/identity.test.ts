import { test } from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { getIdentity } from "../src/identity.ts"

test("gitlab identity: /user + /groups, then cached", async () => {
  process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), "loadout-cache-"))
  let calls = 0
  const server = createServer((req, res) => {
    calls++
    if (req.headers["private-token"] !== "t0k") { res.statusCode = 401; return res.end("{}") }
    res.setHeader("content-type", "application/json")
    if (req.url === "/api/v4/user") return res.end(JSON.stringify({ username: "berk", email: "berk@example.com" }))
    if (req.url?.startsWith("/api/v4/groups")) return res.end(JSON.stringify([{ full_path: "example/backend" }, { full_path: "guilds/go" }]))
    res.statusCode = 404; res.end("{}")
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const url = `http://127.0.0.1:${(server.address() as any).port}`
  try {
    process.env.LOADOUT_TEST_TOKEN = "t0k"
    const cfg = { method: "gitlab" as const, gitlab: { url, token_env: "LOADOUT_TEST_TOKEN" } }
    const id = await getIdentity(cfg)
    assert.deepEqual([id.username, id.groups, id.error], ["berk", ["example/backend", "guilds/go"], undefined])
    const again = await getIdentity(cfg)
    assert.ok(again.cached)
    assert.equal(calls, 2)

    delete process.env.LOADOUT_TEST_TOKEN
    process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), "loadout-cache-"))
    assert.match((await getIdentity(cfg)).error ?? "", /LOADOUT_TEST_TOKEN is not set/)
  } finally {
    server.close()
  }
})

test("git-email identity can be faked for testing", async () => {
  process.env.LOADOUT_EMAIL = "carol@example.com"
  try {
    assert.equal((await getIdentity({ method: "git-email" })).email, "carol@example.com")
  } finally {
    delete process.env.LOADOUT_EMAIL
  }
})
