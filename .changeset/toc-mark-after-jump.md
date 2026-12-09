---
'svelte-zukan': patch
---

fix: the table of contents marks the section in view after a jump that carries headings past the top third of the window in one frame, as dragging the scrollbar or a find in the page does, instead of keeping the section it marked before, and marks none once every heading is below the top third again. A section that a link brought into view still stays marked until the reader scrolls with the wheel or a touch, presses a key, or clicks on the page.
