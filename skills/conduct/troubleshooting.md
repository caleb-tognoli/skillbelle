# conduct — when things go sideways

> Read by the conductor when one of these happens.

- **`[BLOCKED]`**: answer it if the plan or the codebase settles the question; otherwise ask the user.
- **Two parallel batches overlap after all**: tell the later one to wait, merge the earlier one, then send `[SYNC]` to the later one.
- **A batch is much bigger than expected**: the worker and the user split it, and the worker keeps its own part in its plan, or conducts the whole batch itself (`worker.md`). Start a new worker for the rest only if the rest can't wait until this worker finishes.
- **A worker session errors or stops responding**: check its state with your environment's session tools, or ask the user. If it's dead, tell the user and ask whether to restart it from its branch or drop the batch.
- **The user changes the plan mid-run**: commit the updated plan, update the ledger, tell the affected workers (they get the new plan with `[SYNC]`), and re-check the batches and what each waits on (`batching.md`).
- **You've lost track**, for example after your context was summarized: re-read the ledger and list the sessions you started.
