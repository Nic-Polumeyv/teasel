---
'@teasel/parser': patch
---

A parse that cannot answer returns `{ node: null, error: { code, values, pos, end } }` instead of throwing a `SyntaxError`, `values` holding what `args` did by the names Svelte's message gives them, and `answer.locate(error.pos)` gives its line and column
