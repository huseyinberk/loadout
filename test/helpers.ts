import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveLoadout } from "../src/loadout.ts"

export const ROOT = join(import.meta.dirname, "..")
export const DEMO = join(ROOT, "examples", "demo")
/** an empty loadout home so the developer's own ~/.config/loadout never leaks into tests */
export const emptyHome = () => mkdtempSync(join(tmpdir(), "loadout-home-"))
export const NOBODY = { method: "none" }
/** resolve inside the demo folders with this repo as the registry and no identity */
export const at = (dir: string, extra: Record<string, unknown> = {}) =>
  resolveLoadout({ home: emptyHome(), registry: ROOT, directory: join(DEMO, dir), identity: NOBODY, ...extra })
