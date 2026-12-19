---
name: review
description: Code / MR / PR review (read-only)
priority: 1
signals:
  keywords: [review, "code review", MR, PR, "merge request", "pull request", incele]
  patterns: ["/merge_requests/\\d+", "/pull/\\d+"]
permissions:
  - { action: edit, resource: "*", effect: deny }
---
This is a review. Do not modify files. List findings by severity with file:line references.
Correctness > security > performance > readability. Mark matters of taste as "nit".
Answer in the user's language.
