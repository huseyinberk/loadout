import { test } from "node:test"
import assert from "node:assert/strict"
import { permissionRules, selectProfile, findTag } from "../src/select.ts"
import { at } from "./helpers.ts"

test("selection: tag > signals > default", async () => {
  const r = await at("orders-api")
  const pick = (t: string) => selectProfile(t, r.profiles, r.defaultProfile).profile
  assert.equal(pick("order-api is throwing 5xx, what happened?"), "investigate")
  assert.equal(pick("why did this alert fire https://grafana.acme.io/d/abc"), "investigate")
  assert.equal(pick("ORD-123: add a new endpoint"), "feature")
  assert.equal(pick("let's run UAT on checkout"), "uat")
  assert.equal(pick("please look at https://gitlab.x/a/b/-/merge_requests/12 review"), "review")
  assert.equal(pick("hello"), "general")
  assert.equal(pick("checkout için UAT yapalım"), "uat")
  const tagged = selectProfile("#uat look at this", r.profiles, r.defaultProfile)
  assert.deepEqual([tagged.profile, tagged.text, tagged.explicit], ["uat", "look at this", true])
})

test("tags only count for existing profiles", async () => {
  const r = await at("orders-api")
  assert.equal(findTag("fix #123 and #nothing", r.profiles), undefined)
})

test("frontend has its own profile; backend does not", async () => {
  const fe = await at("storefront")
  assert.equal(fe.team, "example-frontend")
  assert.equal(selectProfile("does it match figma?", fe.profiles, "general").profile, "design-qa")
  assert.equal((await at("orders-api")).profiles.has("design-qa"), false)
})

test("permission rules: deny every MCP server and skill, then allow the list", async () => {
  const r = await at("orders-api")
  const rules = permissionRules(r.profiles.get("uat")!, ["playwright", "my server"])
  assert.deepEqual(rules.slice(0, 5), [
    { action: "playwright_*", resource: "*", effect: "deny" },
    { action: "my_server_*", resource: "*", effect: "deny" },
    { action: "playwright_*", resource: "*", effect: "allow" },
    { action: "skill", resource: "*", effect: "deny" },
    { action: "skill", resource: "checkout-uat", effect: "allow" },
  ])
  assert.deepEqual(permissionRules(r.profiles.get("general")!, ["playwright"]), [])
})
