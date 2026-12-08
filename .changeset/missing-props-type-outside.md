---
'svelte-zukan': patch
---

fix: refresh the props table when a props type file outside the Vite root that was not there yet is created, such as `../shared/types.ts`. On Linux and Windows the dev server often missed it.
