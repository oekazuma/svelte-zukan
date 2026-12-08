---
'svelte-zukan': patch
---

fix: keep the size label of the hover measurement inside the preview: it went below the frame for an element with no room above it, such as one at the top of a preview fitted to its content, and past its right edge for one near that edge.
