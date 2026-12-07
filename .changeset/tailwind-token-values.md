---
'svelte-zukan': patch
---

fix: in the Tailwind CSS tokens, show a value that uses a variable with an empty value without extra spaces (or as `none` when nothing is left), order a line height written as a `calc()` of numbers, such as `calc(3 / 2)`, as a multiple of the font size like a plain number, and let no `:root` rule nested in another rule override a root variable.
