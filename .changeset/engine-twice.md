---
'@teasel/parser': patch
---

The Node engine's module evaluated twice in a process, as a test runner resetting its modules does, answers in each: the two no longer share one record of which answer was handed out last
