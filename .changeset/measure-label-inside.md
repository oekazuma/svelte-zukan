---
'svelte-zukan': patch
---

fix: keep the size label of the hover measurement inside the preview: it went below the frame for an element with no room above it, such as one at the top of a preview fitted to its content, and past its right edge for one near that edge. A label wider than the preview, as a long list of classes makes it, wraps, and leaves out classes from its end where it would be taller than the preview, so the size stays in view.
