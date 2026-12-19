import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export const ROOT = join(import.meta.dirname, "..")
export const DEMO = join(ROOT, "examples", "demo")
/** an empty loadout home so the developer's own ~/.config/loadout never leaks into tests */
export const emptyHome = () => mkdtempSync(join(tmpdir(), "loadout-home-"))
