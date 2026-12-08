# SteadyPost Repository Rules

## Git & Branching Rules

1. **Never make changes directly on `main`**:
   - Before creating, editing, or deleting any files in the repository, ALWAYS check the current Git branch (`git branch --show-current` or `git status --short -b`).
   - If the repository is currently on `main` (or `master`), immediately create and switch to a descriptive feature/fix branch (e.g., `git checkout -b feat/<short-description>` or `git checkout -b fix/<short-description>`) **before** making any file modifications.
   - Never commit or push directly to `main`; all changes must go through a dedicated branch and pull request workflow.
