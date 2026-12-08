---
'svelte-zukan': patch
---

fix: in a browser without the Popover API (Firefox before 125), Escape leaves the expanded preview again, and scrolling or resizing the catalog page no longer throws an error.
