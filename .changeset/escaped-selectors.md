---
'svelte-zukan': patch
---

fix: read the Tailwind CSS after a selector with an escaped quote, such as that of `before:content-['x']`. A token whose value refers to a variable declared there kept `var(…)` as its value.
