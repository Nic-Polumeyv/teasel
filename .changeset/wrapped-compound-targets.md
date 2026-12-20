---
'@teasel/parser': patch
---

A name or member inside `as`, `satisfies`, `!` or `<T>x`, in parentheses or not, is a target of any assignment or update: `(x satisfies T) += 1`, `(<T>x)++`, `[(x as T)] = o`
