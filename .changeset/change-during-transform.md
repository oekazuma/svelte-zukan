---
'svelte-zukan': patch
---

fix: do not lose a change that comes while a module of the catalog is being transformed. The catalog reloaded with the old list, metadata or Tailwind CSS data.
