---
'svelte-zukan': patch
---

fix: with the `theme` option set, the `open_component` and `check_accessibility` WebMCP tools ignore a `theme` a call names anyway, which put it in the URL and checked the preview with the other `prefers-color-scheme`.
