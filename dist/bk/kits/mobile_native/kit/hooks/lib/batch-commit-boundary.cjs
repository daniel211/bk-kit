/**
 * batch-commit-boundary.cjs — a commit after each green batch is a supported bk-code shape.
 *
 * Users ask the conductor to commit after every batch and carry on. Until 0.20.7 the FSM only
 * knew one `commit`: terminal. The next batch had no legal way back — `commit → coding` was
 * refused (`allowed: []`) and logged as an `invalid_transition` violation — so the conductor
 * used the reopen path (`--field reopen_reason=...`), which is capped at MAX_REOPENS per episode.
 * Field (X-Game-Pro, session 0027b395, viewer-eta-dashboard, total_batches 8): the reopen limit
 * was hit at B5→B6, the conductor re-ran `--start` with a made-up total_batches 3, the batch
 * counter restarted (B7 recorded as batch 2), workflow-metrics closed 7 `terminal-entry`
 * summaries for one workflow, and 7 invalid_transition violations were logged, all this shape.
 *
 * The rule here: while the batch that was committed is not the plan's last one, `commit` is a
 * batch commit, and a `coding` write that ADVANCES the batch is the ordinary batch boundary —
 * no reason, no reopen budget, no violation. It is recognised in either order the CLI allows:
 *   `--set-phase coding --batch next`            (the write itself carries batch N+1), or
 *   `--batch next`, then `--set-phase coding`    (batch already N+1 on disk when coding lands).
 * The second needs to know which batch the commit closed, so entering `commit` records it as
 * `committed_batch` (fsm transition and post-commit.cjs both). A state without it — written by
 * an older kit — falls back to `batch`, which still covers the first order.
 *
 * The last batch's commit is unchanged: terminal, and only the capped reopen leads back.
 * Pure: no I/O.
 */

'use strict';

/** Workflows whose plans have batches. bk-debug / bk-refactor have none. */
const BATCHED_WORKFLOWS = new Set(['bk-code']);

/** A positive integer, or null. */
function positiveInt(value) {
  const n = Number(value);
  return value !== null && value !== '' && Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * The batch the current `commit` closed: `committed_batch` when entering commit recorded it,
 * else `batch` (older states).
 * @param {object} state
 * @returns {number|null}
 */
function committedBatchOf(state) {
  const s = state || {};
  return positiveInt(s.committed_batch) || positiveInt(s.batch);
}

/**
 * Is the state sitting at a commit that closed a batch other than the plan's last?
 * @param {object} state
 * @returns {boolean}
 */
function isBatchCommit(state) {
  const s = state || {};
  if (s.current_phase !== 'commit') return false;
  const committed = committedBatchOf(s);
  const total = positiveInt(s.total_batches);
  return committed !== null && total !== null && committed < total;
}

/**
 * Is `from → to` the step from a batch commit into the next batch?
 *
 * @param {object} p
 * @param {string|null} p.workflowType
 * @param {object} p.state - state on disk
 * @param {string|null} p.from
 * @param {string} p.to
 * @param {*} p.afterBatch - `batch` as the write leaves it (the on-disk one when it names none)
 * @returns {{committedBatch: number, nextBatch: number}|null}
 */
function judgeBatchContinuation({ workflowType, state, from, to, afterBatch }) {
  if (!BATCHED_WORKFLOWS.has(workflowType) || from !== 'commit' || to !== 'coding') return null;
  if (!isBatchCommit({ ...state, current_phase: from })) return null;
  const committed = committedBatchOf(state);
  const next = positiveInt(afterBatch);
  if (next === null || next <= committed) return null;
  return { committedBatch: committed, nextBatch: next };
}

/**
 * `completed_batches` with `batch` appended unless an entry already names it. Older states hold
 * strings like "batch-1"; they are kept as written.
 * @param {Array|undefined} list
 * @param {number} batch
 * @returns {Array}
 */
function withCompletedBatch(list, batch) {
  const out = Array.isArray(list) ? [...list] : [];
  const numberOf = (entry) => Number(String(entry).replace(/^batch[-_ ]?/i, ''));
  if (!out.some((entry) => numberOf(entry) === batch)) out.push(batch);
  return out;
}

/** The hint for a refused `commit → coding` while the commit was a batch commit. */
function batchCommitHint(state, healthCli) {
  if (!isBatchCommit(state)) return null;
  const committed = committedBatchOf(state);
  return `Batch ${committed} of ${positiveInt(state.total_batches)} was committed — that was a batch ` +
    `commit, not the end. Start the next batch with ${healthCli} --set-phase coding --batch next ` +
    '(no reopen_reason needed).';
}

module.exports = {
  BATCHED_WORKFLOWS, committedBatchOf, isBatchCommit, judgeBatchContinuation,
  withCompletedBatch, batchCommitHint
};
