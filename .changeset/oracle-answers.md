---
'@teasel/parser': patch
---

`a ?? b && c`, an escaped `new` and `async.x(a) => b` are errors; `a < b >= c` in TypeScript, `@a<T>()` and `catch (e) { for (var e of x); }` parse
