#!/usr/bin/env node
// Installs the private-guard pre-push hook and creates an empty word list. Both stay inside .git (never pushed).
import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

const gitDir = resolve(execFileSync("git", ["rev-parse", "--git-dir"], { encoding: "utf8" }).trim())
const root = resolve(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim())
mkdirSync(join(gitDir, "hooks"), { recursive: true })
mkdirSync(join(gitDir, "info"), { recursive: true })
const hook = join(gitDir, "hooks", "pre-push")
writeFileSync(hook, `#!/bin/sh\nexec node "${join(root, "scripts", "private-guard.mjs")}" "$@"\n`)
chmodSync(hook, 0o755)
const list = join(gitDir, "info", "private-words")
if (!existsSync(list)) writeFileSync(list, "# One word or phrase per line; a push that adds any of them is refused.\n# Company names, internal hosts, team names, colleague names, your personal email…\n")
console.log(`pre-push guard installed. Edit your private words in ${list}`)
