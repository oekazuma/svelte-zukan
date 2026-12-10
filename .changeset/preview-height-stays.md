---
'svelte-zukan': patch
---

fix: keep a preview's height for content sized to the viewport that changes while the preview is expanded, such as `min-height: calc(100vh - 64px)` with a message that comes and goes. It used to keep the expanded stage's height after leaving. Content that a script sizes from the window's height, in a padded box or with an offset, no longer grows each time it is measured again, such as on a width preset.
