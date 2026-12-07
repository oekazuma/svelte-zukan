---
'svelte-zukan': patch
---

fix: read `import { 'Section' as Example } from 'svelte-zukan'`, which gave a catalog file with no sections. The code view of a section now shows the import of `Section` when the section reads it as a value, and the imports and types that the `generics` of its `<script>` tag name, and is no longer garbled in a file that starts with two byte order marks.
