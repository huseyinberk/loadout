// Resolves everything for one working directory:
//   registry + configs → identity → team → layers (core → shared → team → me → workspace) → profiles, skills, MCP.
// Shared by the opencode plugin and the CLI.
import { existsSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { expandHome, loadConfig, resolveHome, resolveTeam, teamLocation, workspaceDirs, type LoadoutConfig, type TeamLocation } from "./config.ts"
import { getIdentity, teamsOf, type Identity } from "./identity.ts"
import { loadLayerMcp, loadLayerSkills, loadProfiles, type Layer, type Profile, type SkillFile } from "./profiles.ts"
import { ensureGitPack, packInfo } from "./sources.ts"

export const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
export const CORE_DIR = join(PACKAGE_ROOT, "core")

/** The registry is this repo (loadout.jsonc, shared/, teams/), unless pointed elsewhere. */
export function resolveRegistry(option?: string): string {
  const r = option ?? process.env.LOADOUT_REGISTRY
  return r ? resolve(expandHome(r)) : PACKAGE_ROOT
}

export interface ResolveOptions {
  home?: string
  registry?: string
  directory: string
  teamOverride?: string
  /** clone a git team pack that is not in the cache yet (default true) */
  clone?: boolean
  /** skip the identity lookup (tests, `which --team`) */
  identity?: Identity
}

export interface Resolved {
  home: string
  registry: string
  directory: string
  config: LoadoutConfig
  identity: Identity
  myTeams: string[]
  team?: string
  teamReason: string
  teamLocation?: TeamLocation
  teamCommit?: string
  layers: Layer[]
  profiles: Map<string, Profile>
  skills: SkillFile[]
  mcp: Record<string, any>
  defaultProfile: string
  errors: string[]
  warnings: string[]
}

/** Layers below the personal one for a team: core → shared → team. */
function baseLayers(config: LoadoutConfig, registry: string, team: string | undefined, errors: string[]): { layers: Layer[]; location?: TeamLocation } {
  const layers: Layer[] = [{ name: "core", dir: CORE_DIR }]
  const shared = join(registry, "shared")
  if (existsSync(shared)) layers.push({ name: "shared", dir: shared })
  let location: TeamLocation | undefined
  if (team && config.teams[team]) {
    location = teamLocation(team, config.teams[team])
    if (existsSync(location.dir)) layers.push({ name: `team:${team}`, dir: location.dir })
    else errors.push(`team ${team}: ${location.dir} not found`)
  }
  return { layers, location }
}

/** Effective profiles of a team as the team itself sees them (core → shared → team), for browse/copy/extends. */
export function teamProfiles(config: LoadoutConfig, registry: string, team: string): Map<string, Profile> {
  return loadProfiles(baseLayers(config, registry, team, []).layers).profiles
}

export async function resolveLoadout(opts: ResolveOptions): Promise<Resolved> {
  const home = resolveHome(opts.home)
  const registry = resolveRegistry(opts.registry)
  const errors: string[] = []
  const warnings: string[] = []
  let config: LoadoutConfig
  try {
    config = loadConfig(home, opts.directory, registry)
  } catch (e) {
    config = { teams: {}, files: [], org: {}, registry }
    errors.push(String(e))
  }

  const identity = opts.identity ?? (await getIdentity(config.org.identity, opts.directory))
  if (identity.error) warnings.push(`identity (${identity.method}): ${identity.error}`)
  const myTeams = teamsOf(identity, config.teams)
  const { team, reason } = resolveTeam(config, opts.directory, opts.teamOverride, myTeams)

  // a git team pack (from a config file) is cloned on first use
  let teamCommit: string | undefined
  if (team && config.teams[team]) {
    const loc = teamLocation(team, config.teams[team])
    if (loc.kind === "git") {
      if (opts.clone !== false) {
        const r = await ensureGitPack(team, loc.git)
        if (r.error) errors.push(`team ${team}: ${r.error}`)
        teamCommit = r.commit
      } else teamCommit = packInfo(team)?.commit
    }
  }

  const { layers, location } = baseLayers(config, registry, team, errors)
  layers.push({ name: "me", dir: join(home, "me") })
  for (const d of workspaceDirs(opts.directory)) {
    if (resolve(d) === resolve(registry, ".loadout")) continue
    layers.push({ name: `workspace:${dirname(d)}`, dir: d })
  }

  // `extends: <team>/<profile>` borrows another team's profile
  const lookup = (ref: string) => {
    const [t, p] = ref.split("/", 2)
    if (!config.teams[t]) return undefined
    return teamProfiles(config, registry, t).get(p)
  }
  const loaded = loadProfiles(layers, lookup)
  errors.push(...loaded.errors)
  const defaultProfile = config.default_profile ?? "general"
  if (!loaded.profiles.has(defaultProfile)) warnings.push(`default_profile '${defaultProfile}' does not exist`)

  return {
    home, registry, directory: opts.directory, config, identity, myTeams, team, teamReason: reason, teamLocation: location, teamCommit,
    layers, profiles: loaded.profiles, skills: loadLayerSkills(layers), mcp: loadLayerMcp(layers),
    defaultProfile, errors, warnings,
  }
}
