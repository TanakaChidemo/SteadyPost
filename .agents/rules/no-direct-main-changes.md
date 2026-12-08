---
trigger: always_on
description: Enforce working on feature/fix branches and never modifying files directly on main
---

# Git Branching Policy: Never Work Directly on `main`

- Before creating, modifying, or deleting any tracked project files, verify the active Git branch.
- If the active branch is `main` (or `master`), create and switch to a new branch (`git checkout -b feat/<name>` or `fix/<name>`) before applying any changes.
- Never commit or push directly to `main`.
