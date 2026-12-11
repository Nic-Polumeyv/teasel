---
'@teasel/parser': patch
---

A parse that cannot answer returns `{ node: null, error: { code, args, pos, end } }` instead of throwing a `SyntaxError`, and `answer.locate(error.pos)` gives its line and column
