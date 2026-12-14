/**
 * adhoc-dispatch-feature.cjs — the feature an ad-hoc agent worked on, read from its own prompt.
 *
 * When the shared workflow state is stale for a session (lib/stale-workflow-state.cjs: terminal,
 * and driven by another session), workflow-metrics traces that session's agents as ad hoc instead
 * of under the stale workflow. The feature is then not unknowable: a conductor normally names the
 * plan dir in the dispatch prompt. X-Game-Pro 2026-12-14: session 18269b71's agents worked on
 * `bk/dev/settings-credits/` (KAN-229) while e01b5257's live-activity-redesign sat at `commit`,
 * and were traced as live-activity-redesign. SubagentStop does not carry the prompt, but the
 * agent's own transcript opens with it.
 *
 * Fail-soft and bounded: reads at most HEAD_BYTES of the transcript; any error → null.
 */

'use strict';

const fs = require('fs');

const HEAD_BYTES = 256 * 1024;

// `bk/dev/<slug>/` — `shared` is the cross-feature reports dir, not a feature. Same rule as
// subagent-iteration-cap's extractFeatureKey and dispatch-feature-scope's namedFeatures.
const PLAN_DIR_REF = /\bbk\/dev\/(?!shared\/)([A-Za-z0-9][\w.-]*)\//;

/** The first `bk/dev/<slug>/` a prompt names, lower-cased, else null. */
function featureFromPrompt(prompt) {
  const m = typeof prompt === 'string' ? prompt.match(PLAN_DIR_REF) : null;
  return m ? m[1].toLowerCase() : null;
}

/** Text of a transcript message's content (string, or an array of text parts). */
function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('\n');
}

/**
 * The dispatch prompt: the first `user` message of the agent's transcript, or null.
 * @param {string|null|undefined} transcriptPath
 * @returns {string|null}
 */
function firstUserPrompt(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== 'string') return null;
  let fd = null;
  try {
    fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
    for (const line of buf.slice(0, n).toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }   // a cut-off last line
      const msg = row && row.message;
      if (row && row.type === 'user' && msg) return contentText(msg.content) || null;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

/** featureFromPrompt(firstUserPrompt(path)). */
function adhocFeatureFromTranscript(transcriptPath) {
  return featureFromPrompt(firstUserPrompt(transcriptPath));
}

module.exports = { featureFromPrompt, firstUserPrompt, adhocFeatureFromTranscript };
