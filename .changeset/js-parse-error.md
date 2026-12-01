---
'@teasel/parser': patch
---

An error in JavaScript or TypeScript is `js_parse_error`, as it is to Svelte: its one argument is the sentence that says what is wrong and `end` is `pos`, so every error is raised as `e[code]({ start: pos, end }, ...args)` over Svelte's own
