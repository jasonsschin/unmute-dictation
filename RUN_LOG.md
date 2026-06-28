# Run Log

## Findings For Next Session Prompt

1. Next goal: polish and harden Personal Vocabulary after real-use feedback, especially renderer hot-reload visibility and larger vocabulary management.
2. Suggested next-session prompt: "Continue from the Personal Vocabulary feature. Verify the Settings UI in a running Electron app, add renderer-side refresh when `settings.json` changes externally if needed, and consider import/export or bulk-edit support for larger correction lists. Preserve raw transcript history and keep corrections deterministic."
3. Wrong or incomplete assumptions: CodeGraph was configured in instructions but not initialized in this checkout; the existing worktree already had many unrelated changes in the same files, so implementation had to layer on the current dirty tree instead of a clean base.
4. CodeGraph queries: `codegraph_status` and `codegraph_context` were attempted both without and with `projectPath`; both were under-targeted by environment/index state because `.codegraph/` was not initialized.
5. `rg` fallbacks: used `rg --files` and targeted `rg -n` searches for transcription, settings, STT provider, IPC, and tests because CodeGraph was unavailable.
6. Highest-confidence validation: `npm test` passed 22/22 tests, including vocabulary replacement semantics, hot reload watcher behavior, transcript cleanup/stitching, and API transform prompt correction; `npm run build` completed successfully.
7. Noisy, slow, or misleading validation: the initial watcher test failed because VM-created objects had different prototypes despite identical JSON shape; build emitted an existing Vite dynamic/static import warning for `electron/ffmpeg.ts`.
8. New invariant or danger zone: do not add STT prompt-based vocabulary hints; keep vocabulary as local deterministic post-processing so silence/noise cannot parrot prompt terms. If AGENTS.md is updated, add that CodeGraph may be absent and `rg` fallback usage must be recorded in this run log.
9. Remaining manual-touch point: users still type entries one row at a time in Settings; automate later with import/export or paste-to-bulk-parse support.
10. Reuse or avoid: reuse `tests/vocabulary.test.mjs` for vocabulary semantics and hot reload coverage; reuse `electron/vocabulary.ts` and `electron/transcriptPostProcessing.ts` for pure tests. Avoid using `electron/runtimeLog.ts` as the session handover log because it is app runtime logging.
