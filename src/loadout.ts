// Resolves everything for one working directory: config → team → layers → profiles, skills, MCP.
// Shared by the opencode plugin and the CLI.
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { loadConfig, resolveHome, resolveTeam, teamLocation, workspaceDirs, type LoadoutConfig, type TeamLocation } from "./config.ts"
import { loadLayerMcp, loadLayerSkills, loadProfiles, type Layer, type Profile, type SkillFile } from "./profiles.ts"
import { ensureGitPack, packInfo } from "./sources.ts"

export const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
export const CORE_DIR = join(PACKAGE_ROOT, "core")

export interface ResolveOptions {
  home?: string
  directory: string
  teamOverride?: string
  /** clone a git team pack that is not in the cache yet (default true) */
  clone?: boolean
}

export interface Resolved {
  home: string
  directory: string
  config: LoadoutConfig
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

export async function resolveLoadout(opts: ResolveOptions): Promise<Resolved> {
  const home = resolveHome(opts.home)
  const errors: string[] = []
  const warnings: string[] = []
  let config: LoadoutConfig
  try {
    config = loadConfig(home, opts.directory)
  } catch (e) {
    config = { teams: {}, files: [] }
    errors.push(String(e))
  }
  const { team, reason } = resolveTeam(config, opts.directory, opts.teamOverride)

  const layers: Layer[] = [{ name: "core", dir: CORE_DIR }]
  let location: TeamLocation | undefined
  let teamCommit: string | undefined
  if (team) {
    location = teamLocation(team, config.teams[team])
    if (location.kind === "git") {
      if (opts.clone !== false) {
        const r = await ensureGitPack(team, location.git)
        if (r.error) errors.push(`team ${team}: ${r.error}`)
        teamCommit = r.commit
      } else {
        teamCommit = packInfo(team)?.commit
      }
    }
    if (existsSync(location.dir)) layers.push({ name: `team:${team}`, dir: location.dir })
    else errors.push(`team ${team}: ${location.dir} not found`)
  }
  layers.push({ name: "me", dir: join(home, "me") })
  for (const d of workspaceDirs(opts.directory)) layers.push({ name: `workspace:${dirname(d)}`, dir: d })

  const loaded = loadProfiles(layers)
  errors.push(...loaded.errors)
  const defaultProfile = config.default_profile ?? "general"
  if (!loaded.profiles.has(defaultProfile)) warnings.push(`default_profile '${defaultProfile}' does not exist`)

  return {
    home, directory: opts.directory, config, team, teamReason: reason, teamLocation: location, teamCommit,
    layers, profiles: loaded.profiles, skills: loadLayerSkills(layers), mcp: loadLayerMcp(layers),
    defaultProfile, errors, warnings,
  }
}
