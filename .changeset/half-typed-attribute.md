---
'@teasel/parser': patch
---

Under `errorRecovery`, an attribute whose value is still to be typed (`<div class=`) keeps its element, with an empty value, and a `{` among the attributes that nothing closes is skipped
