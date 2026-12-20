---
'@teasel/parser': patch
---

A pattern in the markup fails where and as Svelte's does: `{#each x as [a.b]}`, which parsed, is `Unexpected token`, and `[x?]` in TypeScript is `A binding element cannot be optional`.
