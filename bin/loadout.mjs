#!/usr/bin/env node
// From a git checkout run the TypeScript source (Node >= 22.18 strips types);
// from node_modules (npm install) run the build in dist/, since Node does not strip types there.
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
const src = new URL("../src/cli.ts", import.meta.url)
const dist = new URL("../dist/cli.js", import.meta.url)
const inNodeModules = fileURLToPath(import.meta.url).includes("/node_modules/")
const entry = !inNodeModules && existsSync(src) ? src : dist
const { main } = await import(entry.href)
await main()
