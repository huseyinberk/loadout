#!/usr/bin/env node
// Pre-push guard: refuses a push whose new commits add a line containing a private word.
// The words live in .git/info/private-words (one per line, # for comments). That file is inside .git, so it is never
// committed or pushed. Install the hook with `npm run guard:install`.
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 64 << 20 })
const gitDir = git("rev-parse", "--git-dir").trim()
const listFile = join(gitDir, "info", "private-words")
if (!existsSync(listFile)) process.exit(0)
const words = readFileSync(listFile, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
if (!words.length) process.exit(0)
const res = words.map((w) => new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"))

// stdin: "<local ref> <local sha> <remote ref> <remote sha>" per ref being pushed
const input = readFileSync(0, "utf8").trim()
const ZERO = /^0+$/
let bad = 0
for (const line of input ? input.split("\n") : []) {
  const [, local, , remote] = line.split(" ")
  if (ZERO.test(local)) continue // deleting a ref
  const range = ZERO.test(remote) ? local : `${remote}..${local}`
  const shas = git("rev-list", range, ...(ZERO.test(remote) ? ["--not", "--remotes"] : [])).split("\n").filter(Boolean)
  for (const sha of shas) {
    const patch = git("show", "--format=%an <%ae>%n%s%n%b", "--unified=0", sha)
    const lines = patch.split("\n").filter((l, i) => i < 3 || (l.startsWith("+") && !l.startsWith("+++")) || l.startsWith("diff --git"))
    for (const l of lines) {
      const hit = res.findIndex((re) => re.test(l))
      if (hit >= 0) { bad++; console.error(`private-guard: ${sha.slice(0, 8)} contains "${words[hit]}": ${l.slice(0, 120)}`) }
    }
  }
}
if (bad) {
  console.error(`\nprivate-guard: push refused (${bad} hit(s)). Move private content to ~/.config/loadout or your organization's copy.`)
  console.error("Words are listed in " + listFile)
  process.exit(1)
}
