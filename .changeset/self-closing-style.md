---
'svelte-zukan': patch
---

fix: read a file that has a component named `Style` or `Script`, or a self-closing `<script />`, next to a preprocessed `<style>`. Such a catalog file could not be parsed, and such a component had no props table.
