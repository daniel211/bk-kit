/**
 * subagent-transcript-diagnostics.cjs - WHY a subagent's final message came back empty.
 *
 * Field review 2026-10-16: 45 of 341 X-Game-Pro traces were `no_output` and nothing recorded the
 * cause. This scans a subagent transcript (agent_transcript_path) and returns a `reason` code
 * plus cheap structural counters. It reads shape only — block TYPES, tool NAMES, sizes — and
 * never copies prompt or response content out of the transcript.
 *
 * Reason codes (the `reason` of a `no_output` trace row):
 *   transcript_path_missing    payload carried no agent_transcript_path
 *   transcript_unreadable      path given but stat/read failed (not flushed yet, or deleted)
 *   transcript_empty           file exists with 0 bytes (SubagentStop fired before the flush)
 *   transcript_parse_error     non-empty, but no line parsed as JSON
 *   no_assistant_turn          parsed, but contains no assistant entry
 *   empty_last_assistant_message  last assistant turn has text block(s), all blank
 *   only_tool_use_in_last_turn last assistant turn ends on a tool call (not SubagentHandback)
 *   empty_handback_message     last turn is SubagentHandback whose message is blank/missing
 *   no_final_text_block        last turn has neither text nor tool_use (e.g. thinking only)
 *
 * Not no_output reasons — the caller uses the returned text, so the row is classified instead
 * of filed as silent:
 *   transcript_final_text  payload's last_assistant_message was empty but the last turn is plain
 *                          text with no tool call (`lastTurnText`).
 *   transcript_handback    last turn's SubagentHandback carries a non-blank string `input.message`
 *                          (`handbackMessage`). Field review 2026-12-05 (X-Game-Pro, 0.20.4): 6 of
 *                          489 completions were filed `empty_handback_message` while every one of
 *                          their handbacks held a 1.3-2.7k char report. This read saw the line the
 *                          caller's earlier tail read had missed (transcript flushed in between),
 *                          and the old check looked only for the tool NAME, never at the message.
 */

'use strict';

const fs = require('fs');

const HANDBACK_TOOL = 'SubagentHandback';
/** Above this the whole file is not read for counting; counters then come from the tail only. */
const MAX_FULL_READ_BYTES = 8 * 1024 * 1024;

function emptyDiagnostics() {
  return { transcript_bytes: null, assistant_turns: null, last_stop_reason: null, last_block_type: null, last_tool: null };
}

/**
 * @param {string|undefined} transcriptPath
 * @returns {{ reason: string, diagnostics: object, lastTurnText: string, handbackMessage: string }}
 *   lastTurnText is the non-blank text of the last assistant turn ('' when none) and
 *   handbackMessage the non-blank `input.message` of its last SubagentHandback ('' when none) —
 *   both used by the caller as fallback sources, never stored.
 */
function diagnoseTranscript(transcriptPath) {
  const diagnostics = emptyDiagnostics();
  if (!transcriptPath || typeof transcriptPath !== 'string') {
    return { reason: 'transcript_path_missing', diagnostics, lastTurnText: '', handbackMessage: '' };
  }
  let raw;
  try {
    const size = fs.statSync(transcriptPath).size;
    diagnostics.transcript_bytes = size;
    if (size === 0) return { reason: 'transcript_empty', diagnostics, lastTurnText: '', handbackMessage: '' };
    const fd = fs.openSync(transcriptPath, 'r');
    try {
      const len = Math.min(size, MAX_FULL_READ_BYTES);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      raw = buf.toString('utf8');
    } finally { try { fs.closeSync(fd); } catch { /* ignore */ } }
  } catch {
    return { reason: 'transcript_unreadable', diagnostics, lastTurnText: '', handbackMessage: '' };
  }

  // Claude Code writes one JSONL line per content block, lines of one turn sharing message.id.
  const turnIds = new Set();
  let parsed = 0;
  let last = null; // { id, blocks: [], stop_reason }
  let anonymous = 0;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    parsed++;
    if (!row || row.type !== 'assistant' || !row.message) continue;
    const id = row.message.id || `anon-${anonymous++}`;
    turnIds.add(id);
    const blocks = Array.isArray(row.message.content) ? row.message.content : [];
    if (!last || last.id !== id) last = { id, blocks: [], stop_reason: null };
    last.blocks.push(...blocks);
    if (row.message.stop_reason) last.stop_reason = row.message.stop_reason;
  }
  if (parsed === 0) return { reason: 'transcript_parse_error', diagnostics, lastTurnText: '', handbackMessage: '' };
  diagnostics.assistant_turns = turnIds.size;
  if (!last) return { reason: 'no_assistant_turn', diagnostics, lastTurnText: '', handbackMessage: '' };

  diagnostics.last_stop_reason = last.stop_reason;
  const tail = last.blocks[last.blocks.length - 1];
  diagnostics.last_block_type = tail && tail.type ? String(tail.type) : null;
  const toolUses = last.blocks.filter(b => b && b.type === 'tool_use');
  if (toolUses.length) diagnostics.last_tool = String(toolUses[toolUses.length - 1].name || '') || null;
  const texts = last.blocks.filter(b => b && b.type === 'text' && typeof b.text === 'string');
  const lastTurnText = texts.map(b => b.text).join('\n').trim() ? texts.map(b => b.text).join('\n') : '';

  const handbacks = toolUses.filter(b => b.name === HANDBACK_TOOL);
  // Last handback with a usable message; a blank or non-string one does not count.
  let handbackMessage = '';
  for (let i = handbacks.length - 1; i >= 0 && !handbackMessage; i--) {
    const msg = handbacks[i].input && handbacks[i].input.message;
    if (typeof msg === 'string' && msg.trim()) handbackMessage = msg;
  }
  const out = (reason) => ({ reason, diagnostics, lastTurnText, handbackMessage });

  if (!toolUses.length && lastTurnText) return out('transcript_final_text');
  if (handbackMessage) return out('transcript_handback');
  if (handbacks.length) return out('empty_handback_message');
  if (toolUses.length) return out('only_tool_use_in_last_turn');
  if (texts.length) return out('empty_last_assistant_message');
  return out('no_final_text_block');
}

module.exports = { diagnoseTranscript, emptyDiagnostics };
