---
'@teasel/parser': patch
---

Every `<` in the markup opens a tag, as it does to Svelte, so `a < b` and `<1>` are `tag_invalid_name`.
