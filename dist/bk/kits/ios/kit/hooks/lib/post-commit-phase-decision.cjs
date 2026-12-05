/**
 * post-commit-phase-decision.cjs — what a successful `git commit` may do to the shared workflow.
 *
 * post-commit.cjs used to write `current_phase: 'commit'` after EVERY commit it saw, in any
 * Bash call, from any session. The workflow state is one file for the whole checkout, so a
 * commit that had nothing to do with the workflow ended it. X-Game-Pro (kit 0.20.4):
 *
 *  - 2026-12-02: a subagent ran `cd ../X-Game-Pro-eta-arrival && git commit` — a SIBLING git
 *    worktree, another ticket. The main checkout's bk-code `android-host-ui` (another session,
 *    at `coding`) jumped to `commit`, closed a bogus terminal-entry summary, and the conductor's
 *    `--set-phase coding` / `--set-phase testing` were then refused: "commit is terminal".
 *  - 2026-12-04 (and 11-27, 12-01): an ad-hoc commit in another session moved a bk-plan at
 *    `planning` to `commit` — a phase bk-plan does not even have — and the later
 *    `--set-phase completed` was refused. 11-27 also moved a bk-code out of `testing`.
 *
 * So a commit now advances the workflow only when the FSM itself would allow `<phase> → commit`
 * (the TRANSITIONS table in fsm-phase-transition.cjs, not a copy of it), and only when it was
 * made in the checkout whose state this hook writes. Everything else records the hash at most.
 *
 * Pure: no I/O. The caller supplies `headHash` (`git rev-parse HEAD` in the project root, or
 * null when git could not answer).
 */

'use strict';

const { TRANSITIONS } = require('./fsm-phase-transition.cjs');

const SET_PHASE_HINT = 'node .claude/cli/bk-health/index.cjs --set-phase commit';

/**
 * @param {Object} state - workflow state (as read, or fresh under the write lock)
 * @param {string|null} commitHash - abbreviated hash from git's `[branch abc1234]` line
 * @param {string|null} headHash - full HEAD of the project root, null when unknown
 * @returns {{action: 'advance'|'recordOnly'|'skip', note: string|null}}
 *   advance    — move to `commit` (history row unless already there) and record the hash
 *   recordOnly — leave phase and history alone, record last_commit_hash
 *   skip       — touch nothing (not even the hash: it feeds the dispatch-cap progress signature)
 */
function decidePostCommit(state, commitHash, headHash) {
  const s = state || {};
  const feature = s.feature || 'unknown';

  // 1. Another checkout. A sibling worktree or another repo leaves this root's HEAD elsewhere.
  //    Unknown HEAD (git failed) or unknown hash: fall through rather than guess.
  if (commitHash && headHash && !String(headHash).startsWith(String(commitHash))) {
    return {
      action: 'skip',
      note: `[POST-COMMIT] Commit ${commitHash} was made outside this checkout (HEAD here is ` +
        `${String(headHash).slice(0, 7)}); workflow "${feature}" left untouched.`
    };
  }

  const type = s.workflow_type || s.command;
  const table = type && TRANSITIONS[type];
  // 3. Unknown or absent workflow type: the FSM enforces nothing for it, keep the old behaviour.
  if (!table) return { action: 'advance', note: null };

  const phase = s.current_phase || null;
  if (phase === 'commit') return { action: 'advance', note: null };
  if ((table[phase] || []).includes('commit')) return { action: 'advance', note: null };

  const hasCommit = Object.prototype.hasOwnProperty.call(table, 'commit');
  return {
    action: 'recordOnly',
    note: `[POST-COMMIT] Commit${commitHash ? ` ${commitHash}` : ''} recorded; workflow ` +
      `"${type}:${feature}" stays at "${phase}".` +
      (hasCommit ? ` Once review is done, \`${SET_PHASE_HINT}\` ends the workflow.` : '')
  };
}

module.exports = { decidePostCommit };
