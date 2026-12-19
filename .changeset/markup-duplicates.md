---
'@teasel/parser': patch
---

A name declared twice in the markup, by two `{@const}` tags or an each block's context and index, no longer fails the parse: the second declaration refers to the first binding, and Svelte's analysis refuses it
