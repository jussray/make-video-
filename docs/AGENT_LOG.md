# Agent log

## 2026-12-31 — exact-head CI coverage

- Observation: main `0d4c3421f9bf40f7fc79d47d266fabfb00beb826` returned the studio workflow and a Workers build, but no protocol workflow. Both workflow definitions restricted path triggers; studio checked the event SHA rather than the exact PR head.
- Repair: run both existing workflow suites for PRs and configured push branches, explicitly check out and validate the candidate SHA, disable persisted checkout credentials, and install locked Node dependencies before protocol tests. Existing test commands and render/browser checks retained. No application files, design, routing, deployment, billing or secrets changed.
- Evidence: inspected exact-base source; focused configuration assertions reproduced missing coverage and exact-head binding, then passed on proposed workflow text. Remote workflow commits: `d15cbaf36072a427afe4a43d51f26f093711d5a7`, `dd5a2d0bb2e63fe783f5597bf49d02af743aa974`. Full local suite unavailable because GitHub checkout from the local environment was blocked by DNS; hosted candidate CI and independent review remain required.
- Founder direction: repair missing/skipped checks and dependencies while preserving individual product pages and avoiding unauthorized releases.
- Rollback: revert the two workflow commits on a reviewed branch (`git revert dd5a2d0bb2e63fe783f5597bf49d02af743aa974 d15cbaf36072a427afe4a43d51f26f093711d5a7`). Preserve this log; no force push or production rollback needed.

## 2026-12-31 — align launch coverage regression with unfiltered CI

- Evidence: exact PR #17 head `729343ffd541c3f63cc20de9b346d58be3e2402e`, failed studio run https://github.com/jussray/make-video-/actions/runs/52924124041. Existing test required literal path entries even though removing path filters increases coverage.
- Fix: assert unfiltered main pushes and pull requests, and reject missing events, main exclusion and restrictive path filters. No change to workflow, product source, gates or deployment.
- Local proof: Node 22.16.0, original test and workflow byte-matched Git blobs `eb9f8eeb8bcd3c05b86a04bc227d9c34fb44a50e` and `57a395958453025c3129519766242902219fd789`. Original 0/1 passed; replacement 7/7 passed, zero skipped. Remote replacement blob `d811ff079d52c0846b81dbca4b5a457c04e983e4` matches the locally tested bytes. Full repository suite, Node 24 hosted runs and runtime parity are not yet established.
- Fix commit: `4dc37ff8438c440e928631ed2acd990149f280d1`. Rollback by reviewed `git revert 4dc37ff8438c440e928631ed2acd990149f280d1` on the repair branch. Preserve this log.
- Founder feedback: exact-head proof, reversible repair, no change to individual project views, no unauthorized release or payment activation.
