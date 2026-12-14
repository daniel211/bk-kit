/**
 * stale-workflow-state.cjs — is the workflow state a leftover of an EARLIER session?
 *
 * .workflow-state.json outlives sessions, and post-commit.cjs pins current_phase at "commit"
 * after a feature lands. A later ad-hoc session (no /bk-* skill) therefore reads a finished
 * feature's state, and everything keyed off it — the agent-trace row, the cost-ledger
 * workflowId, the budget tally — gets charged to that feature (X-Game-Pro, kit 0.13.5: new
 * ad-hoc agents attributed to the previous, long-committed feature).
 *
 * Signal: the latest attributed phase_history row (episodeOwnerSession below) carries the session
 * id that drove the workflow. If that is a real session id and differs from the session now
 * stopping, nobody in this session drove the workflow there and the state is stale. We
 * deliberately do NOT use updated_at: every state write (subagent-cost-capture bumps it on each
 * stop) refreshes it, so it says "touched" about a state nobody worked on.
 *
 * Conservative by construction: anything missing or ambiguous (no session id, non-terminal
 * phase, no matching history entry, placeholder entered_by) returns false, i.e. the old
 * behaviour — attribute to the state as before. Never throws.
 */

'use strict';

const TERMINAL_PHASES = ['commit', 'escalated', 'completed', 'aborted'];

/** entered_by values that are not a session id (fsm-guard / bk-health fallbacks). */
const PLACEHOLDER_ENTERED_BY = ['', 'unknown', 'bk-health-cli', 'reopen'];

/**
 * The session that drove the workflow last — the episode's owner as far as attribution goes —
 * or null when that cannot be told.
 *
 * The LATEST attributed phase_history row decides: fsm-guard / bk-health entries carry
 * `entered_by` (a reopen entry carries it as `session`), and post-commit.cjs's `{from, to}` row
 * carries `entered_by` too. A row with no attribution field at all (an older post-commit row)
 * says nothing and is skipped. A placeholder says "someone the hook could not name"
 * and makes the owner unknown — an older real id further back may not be the last driver.
 *
 * Field (X-Game-Pro, 2026-12-14): session 18269b71 worked ad hoc (settings-credits, KAN-229)
 * while e01b5257's bk-code live-activity-redesign sat at `commit`; every 18269b71 agent was
 * traced as bk-code / live-activity-redesign / commit. All the episode's entries read
 * `entered_by: "bk-health-cli"` — the CLI never knew its session — so the check below could not
 * fire. The CLI now records CLAUDE_CODE_SESSION_ID (bk-health index.cjs).
 *
 * @param {object} state
 * @returns {string|null}
 */
function episodeOwnerSession(state) {
  const history = state && Array.isArray(state.phase_history) ? state.phase_history : [];
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (!h || typeof h !== 'object') continue;
    const raw = h.entered_by === 'reopen' ? h.session : h.entered_by;
    if (raw === undefined && !('session' in h)) continue;      // unattributed legacy row
    const by = typeof raw === 'string' ? raw.trim() : '';
    return PLACEHOLDER_ENTERED_BY.includes(by) ? null : by;
  }
  return null;
}

/**
 * @param {object|null|undefined} state - workflow state
 * @param {string|null|undefined} sessionId - session of the hook now running
 * @returns {boolean} true only when there is positive evidence the terminal state belongs to another session
 */
function isStaleTerminalState(state, sessionId) {
  try {
    if (!state || typeof state !== 'object') return false;
    const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!sid) return false;
    if (!TERMINAL_PHASES.includes(state.current_phase)) return false;
    const owner = episodeOwnerSession(state);
    return Boolean(owner) && owner !== sid;
  } catch {
    return false;
  }
}

/**
 * The state a hook should attribute work to: `{}` (ad-hoc) when the terminal state is stale for
 * this session, otherwise the state unchanged.
 */
function liveStateFor(state, sessionId) {
  return isStaleTerminalState(state, sessionId) ? {} : state;
}

module.exports = { isStaleTerminalState, liveStateFor, episodeOwnerSession, TERMINAL_PHASES };
