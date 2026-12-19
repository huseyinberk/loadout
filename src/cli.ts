// loadout CLI — set up, inspect and debug loadout outside of opencode.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import { execFileSync } from "node:child_process"
import { expandHome, loadConfig, parseJsonc, resolveHome, teamLocation } from "./config.ts"
import { CORE_DIR, PACKAGE_ROOT, resolveLoadout } from "./loadout.ts"
import { permissionRules, selectProfile, score } from "./select.ts"
import { ensureGitPack, packInfo, refreshGitPack } from "./sources.ts"

// ---------------------------------------------------------------- tiny helpers
const c = {
  b: (s: string) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s),
  ok: (s: string) => (process.stdout.isTTY ? `\x1b[32m${s}\x1b[0m` : s),
  warn: (s: string) => (process.stdout.isTTY ? `\x1b[33m${s}\x1b[0m` : s),
  err: (s: string) => (process.stdout.isTTY ? `\x1b[31m${s}\x1b[0m` : s),
}

interface Args { _: string[]; flags: Record<string, string | boolean> }
function parseArgs(argv: string[]): Args {
  const out: Args = { _: [], flags: {} }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2)
      if (v !== undefined) out.flags[k] = v
      else if (argv[i + 1] && !argv[i + 1].startsWith("-")) out.flags[k] = argv[++i]
      else out.flags[k] = true
    } else if (/^-[a-z]$/.test(a)) {
      const map: Record<string, string> = { p: "prompt", y: "yes", h: "help" }
      const k = map[a[1]] ?? a[1]
      if (k === "prompt") out.flags[k] = argv[++i] ?? ""
      else out.flags[k] = true
    } else out._.push(a)
  }
  return out
}

const pkg = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8"))
const HEADER = "// loadout config — https://github.com/huseyinberk/loadout#configuration\n"

function readConfigFile(file: string): any {
  return existsSync(file) ? parseJsonc(readFileSync(file, "utf8")) : { teams: {} }
}
function writeConfigFile(file: string, data: any) {
  if (existsSync(file)) {
    const text = readFileSync(file, "utf8")
    if (/\/\/|\/\*/.test(text.replace(HEADER, ""))) writeFileSync(file + ".bak", text)
  }
  writeFileSync(file, HEADER + JSON.stringify(data, null, 2) + "\n")
}

async function ask(question: string, def = ""): Promise<string> {
  if (!process.stdin.isTTY) return def
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const a = (await rl.question(`${question}${def ? c.dim(` (${def})`) : ""}: `)).trim()
  rl.close()
  return a || def
}

// ---------------------------------------------------------------- opencode config
export function opencodeConfigFile(): string {
  const dir = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "opencode")
  for (const f of ["opencode.jsonc", "opencode.json"]) if (existsSync(join(dir, f))) return join(dir, f)
  return join(dir, "opencode.json")
}

/** What to put in opencode's `plugins`: the package name when installed from npm, else this folder. */
export function pluginEntry(): string {
  return PACKAGE_ROOT.includes("node_modules") ? `${pkg.name}@latest` : PACKAGE_ROOT
}

function pluginRegistered(file: string): { registered: boolean; entry?: string } {
  if (!existsSync(file)) return { registered: false }
  try {
    const cfg = parseJsonc(readFileSync(file, "utf8"))
    const list: any[] = [...(cfg.plugins ?? []), ...(cfg.plugin ?? [])]
    const hit = list
      .map((p) => (typeof p === "string" ? p : p?.package))
      .find((p) => typeof p === "string" && (/loadout/.test(p) || (/^[.~/]/.test(p) && resolve(dirname(file), expandHome(p)) === PACKAGE_ROOT)))
    return { registered: !!hit, entry: hit }
  } catch {
    return { registered: false }
  }
}

/** opencode config files of a project: opencode.json(c) and .opencode/opencode.json(c) in every ancestor */
function projectOpencodeConfigs(dir: string): string[] {
  const out: string[] = []
  let cur = resolve(dir)
  while (true) {
    for (const f of ["opencode.jsonc", "opencode.json", ".opencode/opencode.jsonc", ".opencode/opencode.json"]) {
      if (existsSync(join(cur, f))) out.push(join(cur, f))
    }
    const up = dirname(cur)
    if (up === cur) break
    cur = up
  }
  return out
}

function registerPlugin(file: string): string {
  const entry = pluginEntry()
  const text = existsSync(file) ? readFileSync(file, "utf8") : "{}"
  if (/\/\/|\/\*/.test(text)) {
    return `${file} has comments, so it was not edited. Add this yourself:\n  "plugins": [${JSON.stringify(entry)}]`
  }
  const cfg = JSON.parse(text || "{}")
  cfg.$schema ??= "https://opencode.ai/config.json"
  cfg.plugins = [...(cfg.plugins ?? []), entry]
  mkdirSync(join(file, ".."), { recursive: true })
  if (existsSync(file)) writeFileSync(file + ".bak", text)
  writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n")
  return `added ${JSON.stringify(entry)} to ${file} (backup: ${file}.bak)`
}

// ---------------------------------------------------------------- commands
async function cmdInit(a: Args) {
  const home = resolveHome(a.flags.home as string)
  const yes = !!a.flags.yes
  console.log(c.b(`loadout ${pkg.version} — setup`))
  mkdirSync(join(home, "me", "profiles"), { recursive: true })
  mkdirSync(join(home, "me", "skills"), { recursive: true })
  const cfgFile = join(home, "config.jsonc")
  if (!existsSync(cfgFile)) {
    writeFileSync(cfgFile, readFileSync(join(PACKAGE_ROOT, "examples", "config.jsonc"), "utf8"))
    console.log(`${c.ok("✓")} created ${cfgFile}`)
  } else console.log(`${c.ok("✓")} ${cfgFile} exists`)
  const meReadme = join(home, "me", "profiles", "README.md")
  if (!existsSync(meReadme)) {
    writeFileSync(meReadme, "Personal profiles. A file named like an existing profile (e.g. investigate.md) is merged on top of it;\na new name adds a new profile. Run `loadout profile new <name> --me` to start one.\n")
  }

  const team = (a.flags.team as string) ?? (yes ? "" : await ask("Team pack git URL or folder (empty to skip)"))
  if (team) {
    const name = (a.flags.name as string) ?? (yes ? "team" : await ask("Team name", "team"))
    const match = (a.flags.match as string) ?? (yes ? "" : await ask("Folders/remotes that belong to this team, comma separated globs (empty = default team)"))
    addTeam(home, name, team, match, undefined, !match)
  }

  const ocFile = opencodeConfigFile()
  const reg = pluginRegistered(ocFile)
  if (reg.registered) console.log(`${c.ok("✓")} opencode already loads loadout (${reg.entry})`)
  else {
    const go = yes || /^y/i.test(await ask(`Add loadout to ${ocFile}? [y/N]`, "n"))
    console.log(go ? `${c.ok("✓")} ${registerPlugin(ocFile)}` : `${c.warn("!")} skipped. Add to opencode plugins: ${JSON.stringify(pluginEntry())}`)
  }
  console.log(`\nNext: ${c.b("loadout doctor")}, then just run ${c.b("opencode")} in a repo.`)
}

function addTeam(home: string, name: string, source: string, match: string, description?: string, makeDefault = false) {
  const file = join(home, "config.jsonc")
  const cfg = readConfigFile(file)
  cfg.teams ??= {}
  cfg.teams[name] = {
    source,
    ...(match ? { match: match.split(",").map((s) => s.trim()).filter(Boolean) } : {}),
    ...(description ? { description } : {}),
  }
  if (makeDefault || !cfg.default_team) cfg.default_team = name
  writeConfigFile(file, cfg)
  console.log(`${c.ok("✓")} team ${c.b(name)} → ${source}${cfg.default_team === name ? " (default)" : ""}`)
}

async function cmdTeam(a: Args) {
  const home = resolveHome(a.flags.home as string)
  const [sub, name, source] = a._.slice(1)
  if (sub === "add" && name && source) {
    addTeam(home, name, source, (a.flags.match as string) ?? "", a.flags.description as string, !!a.flags.default)
    const loc = teamLocation(name, { source, base: home })
    if (loc.kind === "git") {
      const r = await ensureGitPack(name, loc.git)
      console.log(r.error ? `${c.err("✗")} ${r.error}` : `${c.ok("✓")} cloned @ ${r.commit?.slice(0, 8)}`)
    } else if (!existsSync(loc.dir)) console.log(`${c.warn("!")} folder ${loc.dir} does not exist yet`)
    return
  }
  if (sub === "remove" && name) {
    const file = join(home, "config.jsonc")
    const cfg = readConfigFile(file)
    delete cfg.teams?.[name]
    if (cfg.default_team === name) delete cfg.default_team
    writeConfigFile(file, cfg)
    return console.log(`${c.ok("✓")} removed team ${name}`)
  }
  if (sub === "default" && name) {
    const file = join(home, "config.jsonc")
    const cfg = readConfigFile(file)
    if (!cfg.teams?.[name]) return console.log(c.err(`no team ${name}`))
    cfg.default_team = name
    writeConfigFile(file, cfg)
    return console.log(`${c.ok("✓")} default team: ${name}`)
  }
  // list
  const cfg = loadConfig(home, process.cwd())
  if (!Object.keys(cfg.teams).length) return console.log("no teams. Add one: loadout team add <name> <git-url|folder> [--match 'glob,glob']")
  for (const [n, t] of Object.entries(cfg.teams)) {
    const info = packInfo(n)
    console.log(`${n === cfg.default_team ? "*" : " "} ${c.b(n.padEnd(12))} ${t.source}`)
    console.log(c.dim(`    match: ${(t.match ?? []).join(", ") || "-"}${info ? `   fetched: ${new Date(info.fetchedAt).toLocaleString()} @ ${info.commit?.slice(0, 8)}` : ""}`))
  }
}

async function cmdSync(a: Args) {
  const home = resolveHome(a.flags.home as string)
  const cfg = loadConfig(home, process.cwd())
  const only = a._[1]
  for (const [n, t] of Object.entries(cfg.teams)) {
    if (only && n !== only) continue
    const loc = teamLocation(n, t)
    if (loc.kind !== "git") { console.log(`  ${n.padEnd(12)} ${c.dim("local folder, nothing to sync")}`); continue }
    const r = await refreshGitPack(n, loc.git, 0, true)
    console.log(`  ${n.padEnd(12)} ${r.error ? c.err(r.error) : `${r.changed ? c.ok("updated") : "up to date"} @ ${r.commit?.slice(0, 8)}`}`)
  }
}

async function cmdWhich(a: Args) {
  const dir = resolve((a._[1] as string) ?? process.cwd())
  const r = await resolveLoadout({ home: a.flags.home as string, directory: dir, teamOverride: a.flags.team as string })
  console.log(`${c.b("folder")}   ${dir}`)
  console.log(`${c.b("team")}     ${r.team ?? "-"} ${c.dim(`(${r.teamReason})`)}`)
  console.log(`${c.b("layers")}   ${r.layers.map((l) => l.name).join(" → ")}`)
  const prompt = a.flags.prompt as string | undefined
  if (prompt === undefined) {
    console.log(`${c.b("profiles")}`)
    for (const p of r.profiles.values()) console.log(`  ${p.name.padEnd(12)} ${p.description} ${c.dim(`[${p.sources.map((s) => s.split(":")[0] + (s.startsWith("team") || s.startsWith("workspace") ? ":" + s.split(":")[1] : "")).join(" + ")}]`)}`)
    console.log(c.dim(`\ntry: loadout which -p "your first message"`))
  } else {
    const sel = selectProfile(prompt, r.profiles, r.defaultProfile)
    console.log(`${c.b("prompt")}   ${prompt}`)
    console.log(`${c.b("profile")}  ${c.ok(sel.profile)} ${c.dim(`(${sel.reason})`)}`)
    const scores = [...r.profiles.values()].map((p) => ({ p: p.name, ...score(prompt, p) })).filter((x) => x.score > 0).sort((x, y) => y.score - x.score)
    if (scores.length) console.log(c.dim(`scores:  ${scores.map((s) => `${s.p}=${s.score}`).join("  ")}`))
    const p = r.profiles.get(sel.profile)!
    const rules = permissionRules(p, Object.keys(r.mcp))
    console.log(`${c.b("session permissions")}${rules.length ? "" : c.dim(" (none — everything stays available)")}`)
    if (p.mcp) console.log(`  deny  <every connected MCP server>_* *${c.dim("   (then the allow/ask/deny list below)")}`)
    for (const x of rules) console.log(`  ${x.effect.padEnd(5)} ${x.action} ${x.resource}`)
    if (p.rules) console.log(`${c.b("rules")}\n${p.rules.split("\n").map((l) => "  " + l).join("\n")}`)
  }
  for (const e of r.errors) console.log(c.err(`error: ${e}`))
  for (const w of r.warnings) console.log(c.warn(`warning: ${w}`))
}

async function cmdDoctor(a: Args) {
  const dir = resolve((a._[1] as string) ?? process.cwd())
  let problems = 0
  const ok = (m: string) => console.log(`${c.ok("✓")} ${m}`)
  const bad = (m: string) => { problems++; console.log(`${c.err("✗")} ${m}`) }
  const warn = (m: string) => console.log(`${c.warn("!")} ${m}`)

  const [major, minor] = process.versions.node.split(".").map(Number)
  if (major > 22 || (major === 22 && minor >= 18)) ok(`node ${process.versions.node}`)
  else warn(`node ${process.versions.node}: the CLI needs >= 22.18 (opencode itself does not)`)
  try {
    const v = execFileSync("opencode", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim()
    if (/v?2\./.test(v)) ok(`opencode ${v}`)
    else bad(`opencode ${v}: loadout needs opencode v2`)
  } catch {
    warn("opencode not found on PATH")
  }
  const oc = opencodeConfigFile()
  const found = [oc, ...projectOpencodeConfigs(dir)].map((f) => ({ f, ...pluginRegistered(f) })).find((x) => x.registered)
  if (found) ok(`opencode loads loadout (${found.entry} in ${found.f})`)
  else bad(`loadout is not in ${oc} plugins (run: loadout init)`)

  const r = await resolveLoadout({ home: a.flags.home as string, directory: dir })
  if (r.config.files.length) ok(`config: ${r.config.files.join(", ")}`)
  else warn(`no config yet (${join(r.home, "config.jsonc")}); only core profiles are active`)
  for (const [n, t] of Object.entries(r.config.teams)) {
    const loc = teamLocation(n, t)
    if (loc.kind === "git") {
      const info = packInfo(n)
      if (!info) bad(`team ${n}: not cloned yet (run: loadout sync ${n})`)
      else ok(`team ${n}: ${t.source} @ ${info.commit?.slice(0, 8)}, fetched ${new Date(info.fetchedAt).toLocaleString()}`)
    } else if (existsSync(loc.dir)) ok(`team ${n}: ${loc.dir}`)
    else bad(`team ${n}: folder ${loc.dir} not found`)
  }
  ok(`here (${dir}): team ${r.team ?? "-"} (${r.teamReason}), ${r.profiles.size} profiles`)

  // profile checks
  const skillNames = new Set(r.skills.map((s) => s.name))
  for (const p of r.profiles.values()) {
    for (const pat of p.signals.patterns) {
      try { new RegExp(pat, "iu") } catch (e) { bad(`profile ${p.name}: bad regex ${pat}: ${String(e)}`) }
    }
    for (const s of p.skills?.allow ?? []) {
      if (!s.includes("*") && !skillNames.has(s)) warn(`profile ${p.name}: skill '${s}' is not shipped by any layer (fine if it is installed globally)`)
    }
    if (!p.description) warn(`profile ${p.name}: no description`)
  }
  for (const e of r.errors) bad(e)
  for (const w of r.warnings) warn(w)
  console.log(problems ? c.err(`\n${problems} problem(s)`) : c.ok("\nall good"))
  process.exitCode = problems ? 1 : 0
}

const PROFILE_TEMPLATE = (name: string) => `---
name: ${name}
description: What this profile is for, in one line
priority: 1
signals:
  keywords: [${name}]
  patterns: []
# mcp:              # omit to leave MCP tools alone
#   allow: ["server_*"]
#   ask: []
# skills:           # omit to leave skills alone
#   allow: []
# permissions:
#   - { action: edit, resource: "*", effect: ask }
---
Rules for the model while this profile is active.
`

async function cmdProfile(a: Args) {
  const [sub, name] = a._.slice(1)
  if (sub !== "new" || !name) return console.log("usage: loadout profile new <name> [--me | --team <name> | --workspace]")
  const home = resolveHome(a.flags.home as string)
  let dir: string
  if (a.flags.team) {
    const cfg = loadConfig(home, process.cwd())
    const t = cfg.teams[a.flags.team as string]
    if (!t) return console.log(c.err(`no team ${a.flags.team}`))
    const loc = teamLocation(a.flags.team as string, t)
    if (loc.kind === "git") return console.log(c.warn(`team ${a.flags.team} is a git pack; add the profile in its repo (cache: ${loc.dir})`))
    dir = join(loc.dir, "profiles")
  } else if (a.flags.workspace) dir = join(process.cwd(), ".loadout", "profiles")
  else dir = join(home, "me", "profiles")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${name}.md`)
  if (existsSync(file)) return console.log(c.warn(`${file} exists`))
  writeFileSync(file, PROFILE_TEMPLATE(name))
  console.log(`${c.ok("✓")} ${file}`)
}

async function cmdPack(a: Args) {
  const [sub, target] = a._.slice(1)
  if (sub !== "init" || !target) return console.log("usage: loadout pack init <folder>")
  const dir = resolve(target)
  if (existsSync(dir) && readdirSync(dir).length) return console.log(c.err(`${dir} is not empty`))
  cpSync(join(PACKAGE_ROOT, "examples", "team-pack"), dir, { recursive: true })
  console.log(`${c.ok("✓")} team pack template in ${dir}\n  next: git init, push to your git host, then: loadout team add <team> <git-url> --match '<glob>'`)
}

const HELP = `${c.b("loadout")} ${pkg.version} — task-aware profiles for opencode

  loadout init                      set up ~/.config/loadout and add the plugin to opencode
  loadout team add <name> <source>  add a team pack (git URL or folder)  [--match 'glob,glob'] [--default]
  loadout team [list]               list teams
  loadout team remove|default <name>
  loadout sync [team]               fetch git team packs now
  loadout which [dir] [-p "text"]   which team/profile applies here, and for a first message
  loadout doctor [dir]              check the setup
  loadout profile new <name>        new profile  [--me (default) | --team <name> | --workspace]
  loadout pack init <folder>        start a team pack repo from the template

  options: --home <dir> (default $LOADOUT_HOME or ~/.config/loadout)
  core profiles: ${CORE_DIR}`

export async function main(argv = process.argv.slice(2)) {
  const a = parseArgs(argv)
  const cmd = a._[0]
  if (a.flags.version) return console.log(pkg.version)
  if (!cmd || a.flags.help || cmd === "help") return console.log(HELP)
  const table: Record<string, (a: Args) => Promise<void>> = {
    init: cmdInit, team: cmdTeam, teams: cmdTeam, sync: cmdSync, which: cmdWhich, doctor: cmdDoctor, profile: cmdProfile, pack: cmdPack,
  }
  const fn = table[cmd]
  if (!fn) { console.log(HELP); process.exitCode = 1; return }
  await fn(a)
}
