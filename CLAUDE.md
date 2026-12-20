# CLAUDE.md

## Parallel multi-agent workflow

Subagents live in `.claude/agents/`: **builder** (writes code in its own worktree), **researcher** (read-only, background), **reviewer** (read-only, git diff only, runs on Haiku, only when I ask).

When I give a task:

1. **Split first.** Break it into independent subtasks that don't touch the same files. Show me the split (subtask, files each one owns, which agent runs it) before starting anything.
2. **Order dependent work.** Subtasks that depend on each other run in order, not in parallel.
3. **Launch builders in parallel.** One builder subagent per independent subtask, all launched at once, as many as the task needs (no fixed cap). Each builder commits on its own branch after each working step.
4. **Outside agents, optional.** While builders run, outside agents can take a subtask in their own worktree:
   ```sh
   git worktree add "../about-me-codex-<task>" -b codex-<task>
   cd "../about-me-codex-<task>" && codex exec --sandbox workspace-write "<subtask>" < /dev/null
   ```
   - `< /dev/null` is required: without it Codex waits for more input on stdin and never starts.
   - `--sandbox workspace-write` lets Codex edit files in its worktree; the default is read-only.
   - Use Codex for one subtask when it's a good fit.
   - Try `agy -p "<subtask>"` the same way (its own worktree and `agy-<task>` branch). If it hangs or returns nothing, drop it and tell me.
   - The repo folder name has a space, so always quote worktree paths.
5. **Test.** After building, run the existing tests of every sub-project that changed (if it has any). Show me only failures.
6. **Merge.** Merge the branches into main one at a time, resolve conflicts, then run the full test suite (below).
7. **Clean up.** Remove each worktree with `git worktree remove "<path>"` and delete merged branches.

Review only on request: don't run the reviewer subagent, `codex exec "Review this diff: ..."` or any agy review unless I explicitly ask ("review this").

Rules:
- Never use `--dangerously-skip-permissions`.
- Never commit `.env` files or secrets (keys, tokens, service-account JSON, gitignored answer lists).
- Merges are local. Push only when I say so: Render and GitHub Pages deploy from main.

## Full test suite

Each Node sub-project has its own tests. Run all of them after merging, and show me only failures:

```sh
for d in "Countries Game" Outlier "Riptide Strike" "Speedboat Racing" Statecraft; do
  (cd "$d" && npm test) || echo "FAILED: $d"
done
sh build.sh   # site assembles without errors
```

A fresh worktree has no `node_modules`: run `npm install` in a sub-project before its tests.
