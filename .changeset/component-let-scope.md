---
'@teasel/parser': patch
---

`let:` names reach what they do in Svelte: a component's own attributes and a child with a `slot` resolve outside them, and `this` inside them where the element is in a slot itself or is a `svelte:element`
