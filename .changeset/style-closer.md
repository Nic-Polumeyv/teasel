---
'@teasel/parser': patch
---

A root `<style>` ends only at `</style>` in lowercase, whitespace allowed before the `>`, as Svelte means it to: `</STYLE>`, `</style x>` and `</styles>` are errors
