# Demo

Two fake teams in one workspace. `.loadout/config.jsonc` defines them; `.opencode/opencode.jsonc` loads
loadout from this repo, so nothing is installed globally.

```bash
cd examples/demo/orders-api
loadout which -p "order-api is throwing 5xx, what happened?"   # → investigate, example-backend skills only
opencode run "order-api is throwing 5xx, what happened?"

cd ../storefront
loadout which -p "does the product card match figma?"           # → design-qa (example-frontend only)
```
