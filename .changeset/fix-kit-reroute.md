---
'svelte-zukan': patch
---

fix: support SvelteKit 3.4.1 in the static catalog. A preview of a component that imports SvelteKit's client runtime, for example through `$app/navigation` or `$app/forms`, failed to load with `__SVELTEKIT_HAS_REROUTE__ is not defined`.
