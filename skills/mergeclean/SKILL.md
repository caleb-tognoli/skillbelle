---
name: mergeclean
description: Land the current branch locally, then clean up and close the session.
---

# mergeclean: land the branch, then clean up

Calling this is the user's explicit request for cleanup. Pass the parameters on: `--squash` | `--rebase` | `--merge`, `--confirm-message`, `--local` and the base branch to `gitmerge`; `--force` to `cleanup`.

1. Run the **`gitmerge` skill**. Keep its report to the outcome line for now.
2. `landed …`, `already landed`, `committed on …` or `already on …`: run the **`cleanup` skill**. On anything else **don't clean up**: say in one line why it stopped, and that `mergeclean` (or `cleanup`) can run again once it's sorted.
3. If cleanup settles a loose end by fixing it now, land the fix with `gitmerge` again, same strategy, then let cleanup carry on.

The final report is cleanup's, headed by gitmerge's outcome line with its strategy and reason, and the project rules it wrote, quoted.
