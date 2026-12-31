# Agent log

## 2026-12-31 — exact-head CI coverage

- Observation: main `0d4c3421f9bf40f7fc79d47d266fabfb00beb826` returned the studio workflow and a Workers build, but no protocol workflow. Both workflow definitions restricted path triggers; studio checked the event SHA rather than the exact PR head.
- Repair: run both existing workflow suites for PRs and configured push branches, explicitly check out and validate the candidate SHA, disable persisted checkout credentials, and install locked Node dependencies before protocol tests. Existing test commands and render/browser checks retained. No application files, design, routing, deployment, billing or secrets changed.
- Evidence: inspected exact-base source; focused configuration assertions reproduced missing coverage and exact-head binding, then passed on proposed workflow text. Remote workflow commits: `d15cbaf36072a427afe4a43d51f26f093711d5a7`, `dd5a2d0bb2e63fe783f5597bf49d02af743aa974`. Full local suite unavailable because GitHub checkout from the local environment was blocked by DNS; hosted candidate CI and independent review remain required.
- Founder direction: repair missing/skipped checks and dependencies while preserving individual product pages and avoiding unauthorized releases.
- Rollback: revert the two workflow commits on a reviewed branch (`git revert dd5a2d0bb2e63fe783f5597bf49d02af743aa974 d15cbaf36072a427afe4a43d51f26f093711d5a7`). Preserve this log; no force push or production rollback needed.
