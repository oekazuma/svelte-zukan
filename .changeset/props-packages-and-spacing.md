---
'svelte-zukan': patch
---

fix: read the props types of a package imported as `pkg/`, which TypeScript reads as the package root, and do not throw on a package whose `package.json` is `null`. A props type no longer keeps the white space inside its brackets or before a separator, as in `Array< 'a' | 'b' >` or `( value: string ) => void`.
