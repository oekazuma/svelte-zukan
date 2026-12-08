---
'svelte-zukan': patch
---

fix: do not take a directive named `title`, such as `style:title`, for a section's title, and print a props type without the trailing commas Prettier writes on broken lines, as in `(item: string, index: number) => void`.
