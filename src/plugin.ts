// opencode-loadout: task-aware profiles for opencode.
//
// Add once to opencode.json `plugins`, then just run `opencode`:
//   - the team is picked from the working directory / git remote
//   - each session's first prompt picks a profile (#tag > signals > default)
//   - the profile becomes session permissions (MCP tools, skills, extra rules) + system rules
//   - `#other` in a later prompt switches profile; `/loadout` shows and changes state
//   - git team packs are cloned on first use and refreshed in the background
import { Plugin } from "@opencode/plugin"
import { appendFileSync } from "node:fs"
import { join } from "node:path"
import { resolveLoadout, type Resolved } from "./loadout.ts"
import { permissionRules, selectProfile } from "./select.ts"
import { refreshGitPack } from "./sources.ts"

interface SessionState {
  profile: string
  reason: string
  auto: boolean
  announce: boolean
}

export interface PluginOptions {
  /** loadout home folder (default $LOADOUT_HOME or ~/.config/loadout) */
  home?: string
  /** registry folder with loadout.jsonc, shared/, teams/ (default: this package, or $LOADOUT_REGISTRY) */
  registry?: string
  /** first line of each answer names the profile (default true) */
  announce?: boolean
  /** true → stderr, "<path>" → append to that file */
  debug?: boolean | string
}

export default Plugin.define({
  id: "loadout",
  async setup(ctx) {
    const directory = ctx.location.directory
    const options = (ctx.options ?? {}) as PluginOptions
    const debug = (...a: unknown[]) => {
      if (!options.debug) return
      const line = `[loadout ${new Date().toISOString()}] ${a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")}\n`
      if (typeof options.debug === "string") appendFileSync(options.debug, line)
      else console.error(line.trimEnd())
    }

    const load = async () =>
      resolveLoadout({
        home: options.home,
        registry: options.registry,
        directory,
        teamOverride: (await ctx.storage.get(`team-override/${directory}`)) as string | undefined,
      })
    let state: Resolved = await load()
    debug("loaded", { team: state.team, reason: state.teamReason, profiles: [...state.profiles.keys()], errors: state.errors })

    // Skills and MCP servers shipped by the layers (team pack, me, workspace).
    await ctx.skill.transform((editor) => {
      for (const s of state.skills) {
        if (editor.get(s.name)) continue
        editor.add({ id: s.name, name: s.name, description: s.description, path: s.path, content: s.content } as any)
      }
    })
    await ctx.mcp.transform((editor) => {
      for (const [name, cfg] of Object.entries(state.mcp)) editor.set(name, cfg)
    })

    const reloadAll = async () => {
      state = await load()
      await ctx.skill.reload()
      await ctx.mcp.reload()
      debug("reloaded", { team: state.team, profiles: [...state.profiles.keys()] })
    }

    // Background refresh of the active git team pack (like opencode's own plugin updates).
    const refresh = async (force = false) => {
      const loc = state.teamLocation
      if (!state.team || loc?.kind !== "git") return
      const ttl = (state.config.update_interval_hours ?? 6) * 3_600_000
      const r = await refreshGitPack(state.team, loc.git, ttl, force)
      if (r.error) debug("refresh", r.error)
      if (r.changed) await reloadAll()
      return r
    }
    void refresh().catch((e) => debug("refresh failed", String(e)))
    const timer = setInterval(() => void refresh().catch(() => {}), 60 * 60 * 1000)

    // ---- per-session state -------------------------------------------------
    const cache = new Map<string, SessionState>()
    const getSession = async (sessionID: string): Promise<SessionState | undefined> => {
      if (cache.has(sessionID)) return cache.get(sessionID)
      const saved = (await ctx.storage.get(`session/${sessionID}`)) as SessionState | undefined
      if (saved) cache.set(sessionID, saved)
      return saved
    }
    const setSession = async (sessionID: string, s: SessionState) => {
      cache.set(sessionID, s)
      await ctx.storage.set(`session/${sessionID}`, s as any)
    }

    const mcpServers = async () => {
      try {
        const r: any = await ctx.mcp.list()
        return ((r?.data ?? r) as any[]).map((s) => s.name as string)
      } catch {
        return Object.keys(state.mcp)
      }
    }

    const applyProfile = async (sessionID: string, name: string, reason: string, auto: boolean) => {
      const profile = state.profiles.get(name)
      if (!profile) return
      const rules = permissionRules(profile, await mcpServers())
      await ctx.session.update({ sessionID, permissions: rules } as any)
      await setSession(sessionID, { profile: name, reason, auto, announce: options.announce !== false })
      debug("apply", sessionID, name, reason, rules)
    }

    // ---- 1) pick the profile when a prompt arrives --------------------------
    await ctx.session.hook("prompt", async (event: any) => {
      if (state.profiles.size === 0) return
      const sessionID: string = event.sessionID
      const text: string = event.prompt?.text ?? ""
      const current = await getSession(sessionID)
      const sel = selectProfile(text, state.profiles, state.defaultProfile)
      if (sel.explicit) event.prompt.text = sel.text

      const shouldSwitch =
        !current || // first prompt of the session
        (sel.explicit && sel.profile !== current.profile) || // user asked with #tag
        (current.auto && current.profile === state.defaultProfile && sel.score > 0) // fallback upgraded by a real signal
      if (shouldSwitch) await applyProfile(sessionID, sel.profile, sel.reason, !sel.explicit)
    })

    // ---- 2) add the profile's rules to every model call ---------------------
    const findState = async (sessionID: string): Promise<SessionState | undefined> => {
      const own = await getSession(sessionID)
      if (own) return own
      try {
        // subagent child sessions inherit permissions; give them the parent's rules too
        const info: any = await ctx.session.get({ sessionID })
        const parent = info?.parentID ?? info?.data?.parentID
        return parent ? findState(parent) : undefined
      } catch {
        return undefined
      }
    }

    await ctx.session.hook("context", async (event: any) => {
      const s = await findState(event.sessionID)
      if (!s) return
      const p = state.profiles.get(s.profile)
      if (!p) return
      const lines = [
        `<loadout profile="${p.name}" team="${state.team ?? "-"}">`,
        `Active work profile: ${p.name} — ${p.description}`,
        p.rules,
      ]
      if (s.announce && (await getSession(event.sessionID)) === s) {
        lines.push(`Make the first line of your answer exactly: "🎒 ${p.name} (${s.reason})"`)
        s.announce = false
        await setSession(event.sessionID, s)
      }
      lines.push("</loadout>")
      event.system.push({ type: "text", text: lines.filter(Boolean).join("\n") })
    })

    // ---- 3) /loadout command ------------------------------------------------
    const status = async (sessionID: string) => {
      const s = await getSession(sessionID)
      const profiles = [...state.profiles.values()]
        .map((p) => `  ${p.name === s?.profile ? "▶" : " "} ${p.name.padEnd(12)} ${p.description}`)
        .join("\n")
      const teams = Object.entries(state.config.teams)
        .map(([n, t]) => `  ${n === state.team ? "▶" : " "} ${n.padEnd(12)} ${t.description ?? t.source}`)
        .join("\n")
      return [
        `🎒 loadout`,
        `team:    ${state.team ?? "-"} (${state.teamReason})${state.teamCommit ? ` @ ${state.teamCommit.slice(0, 8)}` : ""}`,
        `you:     ${state.identity.username ?? state.identity.email ?? "unknown"} → ${state.myTeams.join(", ") || "no team"} (${state.identity.method})`,
        `profile: ${s?.profile ?? "not chosen yet"}${s ? ` (${s.reason})` : ""}`,
        ``,
        `profiles:\n${profiles}`,
        ``,
        `teams:\n${teams || "  (none — add teams/<name>/ to the registry)"}`,
        ``,
        `layers: ${state.layers.map((l) => l.name).join(" → ")}`,
        `registry: ${state.registry}${state.config.org.name ? ` (${state.config.org.name})` : ""}`,
        `config:   ${state.config.files.join(", ") || "-"}`,
        state.errors.length ? `\nerrors:\n  ${state.errors.join("\n  ")}` : "",
        ``,
        `/loadout use <profile> · /loadout team <team> · /loadout team-auto · /loadout sync · /loadout reload   (or #profile in a message)`,
      ].join("\n")
    }

    const say = async (sessionID: string, text: string) => {
      try {
        await ctx.session.synthetic({ sessionID, text, description: "loadout" } as any)
      } catch (e) {
        debug("say failed", String(e))
      }
    }

    await ctx.command.transform((editor) => {
      editor.add({
        name: "loadout",
        description: "Show or change the loadout team/profile: use <profile> | team <team> | team-auto | sync | reload",
        execute: async ({ sessionID, prompt }: any) => {
          const [sub, arg] = String(prompt?.text ?? "").trim().split(/\s+/)
          debug("command", sessionID, sub, arg)
          if (sub === "use" && arg) {
            if (!state.profiles.has(arg)) return say(sessionID, `🎒 no profile named '${arg}'. Run /loadout to list them.`)
            await applyProfile(sessionID, arg, "/loadout use", false)
            return say(sessionID, `🎒 profile: ${arg}`)
          }
          if (sub === "team" && arg) {
            if (!state.config.teams[arg]) return say(sessionID, `🎒 no team named '${arg}'. Add it with \`loadout team add\`.`)
            await ctx.storage.set(`team-override/${directory}`, arg)
            await reloadAll()
            const s = await getSession(sessionID)
            if (s) await applyProfile(sessionID, state.profiles.has(s.profile) ? s.profile : state.defaultProfile, "team changed", s.auto)
            return say(sessionID, `🎒 team: ${arg} (remembered for this folder)`)
          }
          if (sub === "team-auto") {
            await ctx.storage.remove(`team-override/${directory}`)
            await reloadAll()
            return say(sessionID, `🎒 team back to automatic: ${state.team ?? "-"}`)
          }
          if (sub === "sync") {
            const r = await refresh(true)
            return say(sessionID, r ? `🎒 ${state.team}: ${r.error ?? (r.changed ? "updated" : "already up to date")} @ ${r.commit?.slice(0, 8)}` : "🎒 active team is not a git pack")
          }
          if (sub === "reload") {
            await reloadAll()
            return say(sessionID, `🎒 reloaded: ${state.profiles.size} profiles`)
          }
          return say(sessionID, await status(sessionID))
        },
      })
    })

    return () => clearInterval(timer)
  },
})
