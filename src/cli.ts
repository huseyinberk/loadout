// loadout CLI — set up, inspect and debug loadout outside of opencode.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import { execFileSync } from "node:child_process"
import { expandHome, globToRegExp, loadConfig, parseJsonc, resolveHome, teamLocation } from "./config.ts"
import { getIdentity, teamsOf } from "./identity.ts"
import { CORE_DIR, PACKAGE_ROOT, resolveLoadout, resolveRegistry, teamProfiles } from "./loadout.ts"
import { loadProfiles, parseProfile } from "./profiles.ts"
import { permissionRules, selectProfile, score } from "./select.ts"
import { ensureGitPack, packInfo, refreshGitPack } from "./sources.ts"

// ---------------------------------------------------------------- tiny helpers
const tty = () => process.stdout.isTTY
const c = {
  b: (s: string) => (tty() ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (tty() ? `\x1b[2m${s}\x1b[0m` : s),
  ok: (s: string) => (tty() ? `\x1b[32m${s}\x1b[0m` : s),
  warn: (s: string) => (tty() ? `\x1b[33m${s}\x1b[0m` : s),
  err: (s: string) => (tty() ? `\x1b[31m${s}\x1b[0m` : s),
}

interface Args { _: string[]; flags: Record<string, string | boolean> }
function parseArgs(argv: string[]): Args {
  const out: Args = { _: [], flags: {} }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2)
      if (v !== undefined) out.flags[k] = v
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("-")) out.flags[k] = argv[++i]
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
const HEADER = "// loadout personal config — see the repo README\n"
const str = (v: string | boolean | undefined) => (typeof v === "string" ? v : undefined)

/** true when the text is JSONC with comments (plain JSON parses as is; "https://" inside strings is not a comment) */
export function hasComments(text: string): boolean {
  try { JSON.parse(text || "{}"); return false } catch { return true }
}

function readConfigFile(file: string): any {
  return existsSync(file) ? parseJsonc(readFileSync(file, "utf8")) : {}
}
function writeConfigFile(file: string, data: any) {
  mkdirSync(dirname(file), { recursive: true })
  if (existsSync(file)) {
    const text = readFileSync(file, "utf8")
    if (hasComments(text.replace(HEADER, ""))) writeFileSync(file + ".bak", text)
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

const ctxOf = (a: Args) => {
  if (str(a.flags.email)) process.env.LOADOUT_EMAIL = str(a.flags.email)
  const home = resolveHome(str(a.flags.home))
  const registry = resolveRegistry(str(a.flags.registry))
  return { home, registry, config: loadConfig(home, process.cwd(), registry) }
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
  if (hasComments(text)) {
    return `${file} has comments, so it was not edited. Add this yourself:\n  "plugins": [${JSON.stringify(entry)}]`
  }
  const cfg = JSON.parse(text || "{}")
  cfg.$schema ??= "https://opencode.ai/config.json"
  cfg.plugins = [...(cfg.plugins ?? []), entry]
  mkdirSync(dirname(file), { recursive: true })
  if (existsSync(file)) writeFileSync(file + ".bak", text)
  writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n")
  return `added ${JSON.stringify(entry)} to ${file} (backup: ${file}.bak)`
}

// ---------------------------------------------------------------- init / whoami
async function cmdInit(a: Args) {
  const { home, registry, config } = ctxOf(a)
  const yes = !!a.flags.yes
  console.log(c.b(`loadout ${pkg.version} — setup${config.org.name ? ` for ${config.org.name}` : ""}`))
  mkdirSync(join(home, "me", "profiles"), { recursive: true })
  mkdirSync(join(home, "me", "skills"), { recursive: true })
  const meReadme = join(home, "me", "profiles", "README.md")
  if (!existsSync(meReadme)) {
    writeFileSync(meReadme, "Personal profiles. A file named like an existing profile (e.g. investigate.md) is merged on top of it;\na new name adds a new profile. Run `loadout profile new <name>` to start one.\n")
  }
  console.log(`${c.ok("✓")} personal layer: ${join(home, "me")}`)

  // which team am I in?
  const identity = await getIdentity(config.org.identity)
  const mine = teamsOf(identity, config.teams)
  const teams = Object.keys(config.teams)
  const who = identity.username ?? identity.email ?? "unknown"
  if (mine.length) console.log(`${c.ok("✓")} you are ${c.b(who)} → team ${c.b(mine.join(", "))} (${identity.method})`)
  else console.log(`${c.warn("!")} ${who} is not listed in any team${identity.error ? ` (${identity.error})` : ""}`)
  let pin = str(a.flags.team)
  if (!pin && !mine.length && teams.length && !yes) {
    console.log(`  teams: ${teams.join(", ")}`)
    pin = await ask("Your team (empty = decide by repo only)")
  }
  if (pin) {
    if (!config.teams[pin]) console.log(c.err(`  no team ${pin} in ${registry}/teams`))
    else {
      const file = join(home, "config.jsonc")
      writeConfigFile(file, { ...readConfigFile(file), team: pin })
      console.log(`${c.ok("✓")} pinned your team: ${pin} (${file}). Better: add yourself to teams/${pin}/team.jsonc "members".`)
    }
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

async function cmdWhoami(a: Args) {
  const { config } = ctxOf(a)
  const id = await getIdentity(config.org.identity, process.cwd())
  const mine = teamsOf(id, config.teams)
  console.log(`${c.b("method")}  ${id.method}${id.cached ? c.dim(" (cached)") : ""}`)
  if (id.username) console.log(`${c.b("user")}    ${id.username}`)
  console.log(`${c.b("email")}   ${id.email ?? "-"}`)
  if (id.groups) console.log(`${c.b("groups")}  ${id.groups.join(", ") || "-"}`)
  console.log(`${c.b("teams")}   ${mine.join(", ") || "none"}${config.team ? c.dim(`   (pinned in config: ${config.team})`) : ""}`)
  if (id.error) console.log(c.warn(`warning: ${id.error}`))
}

// ---------------------------------------------------------------- teams
function addTeam(home: string, name: string, source: string, match: string, description?: string) {
  const file = join(home, "config.jsonc")
  const cfg = readConfigFile(file)
  cfg.teams ??= {}
  cfg.teams[name] = {
    source,
    ...(match ? { match: match.split(",").map((s) => s.trim()).filter(Boolean) } : {}),
    ...(description ? { description } : {}),
  }
  writeConfigFile(file, cfg)
  console.log(`${c.ok("✓")} team ${c.b(name)} → ${source}`)
}

async function cmdTeam(a: Args) {
  const { home, config } = ctxOf(a)
  const [sub, name, source] = a._.slice(1)
  if (sub === "add" && name && source) {
    addTeam(home, name, source, str(a.flags.match) ?? "", str(a.flags.description))
    const loc = teamLocation(name, { source, base: home })
    if (loc.kind === "git") {
      const r = await ensureGitPack(name, loc.git)
      console.log(r.error ? `${c.err("✗")} ${r.error}` : `${c.ok("✓")} cloned @ ${r.commit?.slice(0, 8)}`)
    } else if (!existsSync(loc.dir)) console.log(`${c.warn("!")} folder ${loc.dir} does not exist yet`)
    return
  }
  if ((sub === "remove" || sub === "use") && name) {
    const file = join(home, "config.jsonc")
    const cfg = readConfigFile(file)
    if (sub === "remove") delete cfg.teams?.[name]
    else {
      if (!config.teams[name]) return console.log(c.err(`no team ${name}`))
      cfg.team = name
    }
    writeConfigFile(file, cfg)
    return console.log(`${c.ok("✓")} ${sub === "use" ? `your team: ${name}` : `removed team ${name}`}`)
  }
  if (sub === "unpin") {
    const file = join(home, "config.jsonc")
    const cfg = readConfigFile(file)
    delete cfg.team
    writeConfigFile(file, cfg)
    return console.log(`${c.ok("✓")} your team is decided by identity again`)
  }
  // list
  if (!Object.keys(config.teams).length) return console.log("no teams. Add a folder under teams/ in the registry, or: loadout team add <name> <git-url|folder>")
  for (const [n, t] of Object.entries(config.teams)) {
    const info = packInfo(n)
    console.log(`${n === config.team ? "*" : " "} ${c.b(n.padEnd(18))} ${t.description ?? ""} ${c.dim(t.origin === "registry" ? "[registry]" : `[${t.source}]`)}`)
    const extra = [
      t.match?.length ? `repos: ${t.match.join(", ")}` : "",
      t.gitlab_groups?.length ? `groups: ${t.gitlab_groups.join(", ")}` : "",
      t.members?.length ? `${t.members.length} members` : "",
      info ? `fetched ${new Date(info.fetchedAt).toLocaleString()} @ ${info.commit?.slice(0, 8)}` : "",
    ].filter(Boolean)
    if (extra.length) console.log(c.dim(`    ${extra.join("   ")}`))
  }
}

async function cmdSync(a: Args) {
  const { config } = ctxOf(a)
  const only = a._[1]
  let any = false
  for (const [n, t] of Object.entries(config.teams)) {
    if (only && n !== only) continue
    const loc = teamLocation(n, t)
    if (loc.kind !== "git") continue
    any = true
    const r = await refreshGitPack(n, loc.git, 0, true)
    console.log(`  ${n.padEnd(18)} ${r.error ? c.err(r.error) : `${r.changed ? c.ok("updated") : "up to date"} @ ${r.commit?.slice(0, 8)}`}`)
  }
  if (!any) console.log(c.dim("no git team packs; registry teams update with the plugin itself (opencode updates it)"))
}

// ---------------------------------------------------------------- browse / copy
const shortSources = (sources: string[]) =>
  sources.map((s) => { const [layer, rest] = s.split(":"); return layer === "team" || layer === "workspace" ? `${layer}:${rest}` : layer }).join(" + ")

async function cmdBrowse(a: Args) {
  const { registry, config } = ctxOf(a)
  const ref = a._[1]
  if (!ref) {
    for (const [n, t] of Object.entries(config.teams)) {
      const own = teamProfiles(config, registry, n)
      const names = [...own.values()].filter((p) => p.sources.some((s) => s.startsWith(`team:${n}`))).map((p) => p.name)
      console.log(`${c.b(n.padEnd(18))} ${t.description ?? ""}`)
      console.log(c.dim(`    profiles: ${names.join(", ") || "(only shared/core)"}`))
    }
    console.log(c.dim(`\nloadout browse <team>  ·  loadout browse <team>/<profile>  ·  loadout copy <team>/<profile>`))
    return
  }
  const [team, prof] = ref.split("/", 2)
  if (!config.teams[team]) return console.log(c.err(`no team ${team}`))
  const profiles = teamProfiles(config, registry, team)
  if (!prof) {
    console.log(c.b(`${team}`) + `  ${config.teams[team].description ?? ""}`)
    for (const p of profiles.values()) console.log(`  ${p.name.padEnd(14)} ${p.description} ${c.dim(`[${shortSources(p.sources)}]`)}`)
    return
  }
  const p = profiles.get(prof)
  if (!p) return console.log(c.err(`${team} has no profile ${prof}`))
  console.log(c.b(`${team}/${p.name}`) + `  ${p.description}  ${c.dim(`[${shortSources(p.sources)}]`)}`)
  console.log(`signals:  ${[...p.signals.keywords, ...p.signals.patterns.map((x) => `/${x}/`)].join(", ") || "-"}`)
  if (p.mcp) console.log(`mcp:      allow ${p.mcp.allow.join(", ") || "(none)"}${p.mcp.ask.length ? `; ask ${p.mcp.ask.join(", ")}` : ""}${p.mcp.deny.length ? `; deny ${p.mcp.deny.join(", ")}` : ""}`)
  if (p.skills) console.log(`skills:   ${p.skills.allow.join(", ") || "(none)"}`)
  for (const r of p.permissions) console.log(`perm:     ${r.effect} ${r.action} ${r.resource}`)
  console.log(`\n${p.rules}`)
  for (const s of p.sources.filter((s) => s.startsWith(`team:${team}`))) console.log(c.dim(`\nfile: ${s.slice(s.indexOf(":", 5) + 1)}`))
}

async function cmdCopy(a: Args) {
  const { home, registry, config } = ctxOf(a)
  const ref = a._[1]
  const [from, prof] = (ref ?? "").split("/", 2)
  if (!from || !prof) return console.log("usage: loadout copy <team>/<profile> [--to <team> | --me] [--as <name>] [--extend]")
  const t = config.teams[from]
  if (!t) return console.log(c.err(`no team ${from}`))
  const name = str(a.flags.as) ?? prof
  let destDir: string
  if (str(a.flags.to)) {
    const to = str(a.flags.to)!
    if (!config.teams[to]) return console.log(c.err(`no team ${to}`))
    const loc = teamLocation(to, config.teams[to])
    if (loc.kind === "git") return console.log(c.warn(`team ${to} is a git pack; copy into its repo instead`))
    destDir = join(loc.dir, "profiles")
  } else destDir = join(home, "me", "profiles")
  const dest = join(destDir, `${name}.md`)
  if (existsSync(dest) && !a.flags.force) return console.log(c.err(`${dest} exists (use --force)`))
  mkdirSync(destDir, { recursive: true })

  if (a.flags.extend) {
    // a thin profile that follows the original as it evolves
    writeFileSync(dest, `---\nname: ${name}\nextends: ${from}/${prof}\n---\nYour additions on top of ${from}/${prof}.\n`)
  } else {
    // copy the team's own file(s) for this profile; core/shared parts still come in through the layers
    const src = join(teamLocation(from, t).dir, "profiles", `${prof}.md`)
    if (existsSync(src)) {
      copyFileSync(src, dest)
      if (name !== prof) writeFileSync(dest, readFileSync(dest, "utf8").replace(/^name:.*$/m, `name: ${name}`))
    } else {
      const eff = teamProfiles(config, registry, from).get(prof)
      if (!eff) return console.log(c.err(`${from} has no profile ${prof}`))
      return console.log(c.warn(`${from}/${prof} only comes from core/shared; nothing team-specific to copy`))
    }
  }
  console.log(`${c.ok("✓")} ${relative(process.cwd(), dest) || dest}${a.flags.extend ? c.dim(`  (extends ${from}/${prof})`) : ""}`)
}

// ---------------------------------------------------------------- which / doctor / registry check
async function cmdWhich(a: Args) {
  if (str(a.flags.email)) process.env.LOADOUT_EMAIL = str(a.flags.email)
  const dir = resolve(a._[1] ?? process.cwd())
  const r = await resolveLoadout({ home: str(a.flags.home), registry: str(a.flags.registry), directory: dir, teamOverride: str(a.flags.team) })
  console.log(`${c.b("folder")}   ${dir}`)
  console.log(`${c.b("you")}      ${r.identity.username ?? r.identity.email ?? "unknown"} → ${r.myTeams.join(", ") || "no team"} ${c.dim(`(${r.identity.method})`)}`)
  console.log(`${c.b("team")}     ${r.team ?? "-"} ${c.dim(`(${r.teamReason})`)}`)
  console.log(`${c.b("layers")}   ${r.layers.map((l) => l.name).join(" → ")}`)
  const prompt = str(a.flags.prompt)
  if (prompt === undefined) {
    console.log(`${c.b("profiles")}`)
    for (const p of r.profiles.values()) console.log(`  ${p.name.padEnd(14)} ${p.description} ${c.dim(`[${shortSources(p.sources)}]`)}`)
    console.log(c.dim(`\ntry: loadout which -p "your first message"`))
  } else {
    const sel = selectProfile(prompt, r.profiles, r.defaultProfile)
    console.log(`${c.b("prompt")}   ${prompt}`)
    console.log(`${c.b("profile")}  ${c.ok(sel.profile)} ${c.dim(`(${sel.reason})`)}`)
    const scores = [...r.profiles.values()].map((p) => ({ p: p.name, ...score(prompt, p) })).filter((x) => x.score > 0).sort((x, y) => y.score - x.score)
    if (scores.length) console.log(c.dim(`scores:  ${scores.map((s) => `${s.p}=${s.score}`).join("  ")}`))
    const p = r.profiles.get(sel.profile)!
    const rules = permissionRules(p, Object.keys(r.mcp))
    console.log(`${c.b("session permissions")}${rules.length || p.mcp ? "" : c.dim(" (none — everything stays available)")}`)
    if (p.mcp) console.log(`  deny  <every connected MCP server>_* *${c.dim("   (then the allow/ask/deny list below)")}`)
    for (const x of rules) console.log(`  ${x.effect.padEnd(5)} ${x.action} ${x.resource}`)
    if (p.rules) console.log(`${c.b("rules")}\n${p.rules.split("\n").map((l) => "  " + l).join("\n")}`)
  }
  for (const e of r.errors) console.log(c.err(`error: ${e}`))
  for (const w of r.warnings) console.log(c.warn(`warning: ${w}`))
}

async function cmdDoctor(a: Args) {
  if (str(a.flags.email)) process.env.LOADOUT_EMAIL = str(a.flags.email)
  const dir = resolve(a._[1] ?? process.cwd())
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

  const r = await resolveLoadout({ home: str(a.flags.home), registry: str(a.flags.registry), directory: dir })
  ok(`registry: ${r.registry}${r.config.org.name ? ` (${r.config.org.name})` : ""}, ${Object.keys(r.config.teams).length} teams`)
  const who = r.identity.username ?? r.identity.email
  if (r.myTeams.length) ok(`you: ${who} → ${r.myTeams.join(", ")} (${r.identity.method})`)
  else if (r.config.team) ok(`you: team ${r.config.team} (pinned in config)`)
  else warn(`you: ${who ?? "unknown"} is in no team — add yourself to teams/<team>/team.jsonc "members", or: loadout team use <team>`)
  for (const [n, t] of Object.entries(r.config.teams)) {
    const loc = teamLocation(n, t)
    if (loc.kind === "git") {
      const info = packInfo(n)
      if (!info) warn(`team ${n}: not cloned yet (run: loadout sync ${n})`)
      else ok(`team ${n}: ${t.source} @ ${info.commit?.slice(0, 8)}, fetched ${new Date(info.fetchedAt).toLocaleString()}`)
    } else if (!existsSync(loc.dir)) bad(`team ${n}: folder ${loc.dir} not found`)
  }
  ok(`here (${dir}): team ${r.team ?? "-"} (${r.teamReason}), ${r.profiles.size} profiles`)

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

/** Validate the whole registry: meant for the registry's CI. */
async function cmdRegistry(a: Args) {
  const sub = a._[1]
  if (sub !== "check") return console.log("usage: loadout registry check [--registry <dir>]")
  const registry = resolveRegistry(str(a.flags.registry))
  const home = join(registry, ".no-home") // ignore personal configs
  let problems = 0
  const bad = (m: string) => { problems++; console.log(`${c.err("✗")} ${m}`) }
  const warn = (m: string) => console.log(`${c.warn("!")} ${m}`)
  let config
  try {
    config = loadConfig(home, undefined, registry)
  } catch (e) {
    bad(String(e)); process.exitCode = 1; return
  }
  console.log(c.b(`registry ${registry}${config.org.name ? ` (${config.org.name})` : ""}: ${Object.keys(config.teams).length} teams`))

  const method = config.org.identity?.method
  if (method && !["git-email", "gitlab", "none"].includes(method)) bad(`loadout.jsonc: unknown identity.method '${method}'`)
  if (method === "gitlab" && !config.org.identity?.gitlab?.url) bad("loadout.jsonc: identity.gitlab.url is required for method gitlab")
  if (config.org.default_team && !config.teams[config.org.default_team]) bad(`loadout.jsonc: default_team '${config.org.default_team}' does not exist`)

  // shared layer must parse
  const sharedDir = join(registry, "shared", "profiles")
  if (existsSync(sharedDir)) for (const f of readdirSync(sharedDir).filter((f) => f.endsWith(".md") && !/^readme\.md$/i.test(f))) {
    try { parseProfile(join(sharedDir, f), "shared") } catch (e) { bad(`shared/profiles/${f}: ${String(e)}`) }
  }

  const memberOf = new Map<string, string[]>()
  const repoGlobs: { team: string; glob: string }[] = []
  for (const [n, t] of Object.entries(config.teams)) {
    if (t.origin !== "registry") continue
    const tdir = join(registry, "teams", n)
    if (!existsSync(join(tdir, "team.jsonc"))) warn(`teams/${n}: no team.jsonc (no members, no repos)`)
    if (!t.description) warn(`teams/${n}: no description`)
    for (const m of t.members ?? []) memberOf.set(m.toLowerCase(), [...(memberOf.get(m.toLowerCase()) ?? []), n])
    for (const g of t.match ?? []) {
      try { globToRegExp(g) } catch (e) { bad(`teams/${n}: bad repo glob ${g}`) }
      repoGlobs.push({ team: n, glob: g })
    }
    // profiles of this team, including cross-team extends
    const pdir = join(tdir, "profiles")
    if (existsSync(pdir)) for (const f of readdirSync(pdir).filter((f) => f.endsWith(".md") && !/^readme\.md$/i.test(f))) {
      try { parseProfile(join(pdir, f), `team:${n}`) } catch (e) { bad(`teams/${n}/profiles/${f}: ${String(e)}`) }
    }
    const r = await resolveLoadout({ home, registry, directory: tdir, teamOverride: n, identity: { method: "none" }, clone: false })
    for (const e of r.errors) bad(`teams/${n}: ${e}`)
    for (const p of r.profiles.values()) {
      for (const pat of p.signals.patterns) { try { new RegExp(pat, "iu") } catch (e) { bad(`teams/${n} profile ${p.name}: bad regex ${pat}`) } }
    }
  }
  for (const [m, ts] of memberOf) if (ts.length > 1) warn(`${m} is a member of ${ts.join(" and ")} (the first one is used unless the repo decides)`)
  const seen = new Map<string, string>()
  for (const { team, glob } of repoGlobs) {
    const prev = seen.get(glob)
    if (prev && prev !== team) bad(`repo glob ${glob} is claimed by both ${prev} and ${team}`)
    seen.set(glob, team)
  }
  console.log(problems ? c.err(`\n${problems} problem(s)`) : c.ok("all good"))
  process.exitCode = problems ? 1 : 0
}

// ---------------------------------------------------------------- scaffolding
const PROFILE_TEMPLATE = (name: string) => `---
name: ${name}
description: What this profile is for, in one line
priority: 1
signals:
  keywords: [${name}]
  patterns: []
# extends: other-team/${name}   # start from another team's profile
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
  if (sub !== "new" || !name) return console.log("usage: loadout profile new <name> [--me (default) | --team <name> | --shared | --workspace]")
  const { home, registry, config } = ctxOf(a)
  let dir: string
  if (str(a.flags.team)) {
    const t = config.teams[str(a.flags.team)!]
    if (!t) return console.log(c.err(`no team ${a.flags.team}`))
    const loc = teamLocation(str(a.flags.team)!, t)
    if (loc.kind === "git") return console.log(c.warn(`team ${a.flags.team} is a git pack; add the profile in its repo`))
    dir = join(loc.dir, "profiles")
  } else if (a.flags.shared) dir = join(registry, "shared", "profiles")
  else if (a.flags.workspace) dir = join(process.cwd(), ".loadout", "profiles")
  else dir = join(home, "me", "profiles")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${name}.md`)
  if (existsSync(file)) return console.log(c.warn(`${file} exists`))
  writeFileSync(file, PROFILE_TEMPLATE(name))
  console.log(`${c.ok("✓")} ${file}`)
}

async function cmdTeamNew(a: Args) {
  const name = a._[2]
  if (!name) return console.log("usage: loadout team new <name> [--description '...']")
  const registry = resolveRegistry(str(a.flags.registry))
  const dir = join(registry, "teams", name)
  if (existsSync(dir)) return console.log(c.err(`${dir} exists`))
  cpSync(join(PACKAGE_ROOT, "examples", "team-pack"), dir, { recursive: true })
  const tj = join(dir, "team.jsonc")
  writeFileSync(tj, readFileSync(tj, "utf8").replace('"<one line>"', JSON.stringify(str(a.flags.description) ?? `${name} team`)))
  console.log(`${c.ok("✓")} ${dir}\n  edit team.jsonc (members, repos), then the profiles; open a merge request.`)
}

const HELP = `${c.b("loadout")} ${pkg.version} — task-aware profiles for opencode

 setup
  loadout init                         personal layer + team + add the plugin to opencode
  loadout whoami                       who you are and which team(s) you are in
  loadout doctor [dir]                 check everything

 explore
  loadout which [dir] [-p "text"]      team, layers and profiles here; with -p: the profile a first message gets
  loadout browse [team[/profile]]      all teams and their profiles
  loadout copy <team>/<profile>        copy a profile to your personal layer  [--to <team>] [--as <name>] [--extend]

 change
  loadout profile new <name>           new profile  [--me (default) | --team <t> | --shared | --workspace]
  loadout team new <name>              new team folder in the registry (teams/<name>/)
  loadout team [list] | use <t> | unpin  list teams · pin your team · back to identity
  loadout team add <name> <git|folder> extra team pack outside the registry  [--match 'glob,glob']
  loadout sync [team]                  fetch git team packs now
  loadout registry check               validate the whole registry (for CI)

  options: --home <dir> (~/.config/loadout) · --registry <dir> (this repo) · --email <addr> (pretend to be someone)
  core profiles: ${CORE_DIR}`

export async function main(argv = process.argv.slice(2)) {
  const a = parseArgs(argv)
  const cmd = a._[0]
  if (a.flags.version) return console.log(pkg.version)
  if (!cmd || a.flags.help || cmd === "help") return console.log(HELP)
  if ((cmd === "team" || cmd === "teams") && a._[1] === "new") return cmdTeamNew(a)
  const table: Record<string, (a: Args) => Promise<void>> = {
    init: cmdInit, whoami: cmdWhoami, team: cmdTeam, teams: cmdTeam, sync: cmdSync, which: cmdWhich, doctor: cmdDoctor,
    browse: cmdBrowse, copy: cmdCopy, profile: cmdProfile, registry: cmdRegistry,
  }
  const fn = table[cmd]
  if (!fn) { console.log(HELP); process.exitCode = 1; return }
  await fn(a)
}
