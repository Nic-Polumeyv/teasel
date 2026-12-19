---
'@teasel/parser': patch
---

Every `<` in the markup opens a tag, as it does to Svelte: `a < b` or `<1>` is `tag_invalid_name` where it was text, `<É />` is a component; and a root `<script>` ends only at `</script>` in lowercase, whitespace allowed before the `>`
