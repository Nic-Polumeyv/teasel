---
'@teasel/parser': patch
---

A numeric character reference decodes as Svelte decodes it: NUL, a surrogate and what is past U+10FFFF are U+FFFD, and U+10FFFF is itself
