---
paths:
  - bk/dev/shared/.workflow-state.json
---

<!-- Scoped to the state file only: bk/dev/** loaded it into every subagent reading a plan. See docs/kit-dev/add-rule.md. -->

# Workflow State Machine

> Enforces valid phase transitions for FSM commands. Prevents phase-skipping after compaction.

---

## `/bk-code` Transitions

```
(none) → plan → coding → testing → review → [fix-loop max 2] → commit
                  ↑                   ↓
                  └── review ─────────┘ (fix loop)
```

| From | To | Required Artifact |
|------|----|-------------------|
| (none) | plan | — |
| plan | coding | Plan approved, skills loaded |
| coding | testing | Impl report exists for every sub-task in the batch |
| testing | review | Test agents complete, or test evidence recorded (advisory, never blocks — see below) |
| review | commit | All post-tasks complete |
| review | coding | Fix loop: `quality_fix_count < 2` AND critical/major findings |

`testing → coding` is not an edge: a test failure is recorded at `testing → review` (evidence
note), and the fix loop is `review → coding`.

### Reopen after `commit` (follow-up fix, review comment, CI failure)

`commit` has no ordinary outgoing edge. The way back is explicit — the write must carry a reason:

```bash
node .claude/cli/bk-health/index.cjs --set-phase coding --field reopen_reason="<why>"   # or testing
```

(Edit path: put `"reopen_reason": "<why>"` in the same write.) Targets: bk-code `coding|testing`,
bk-debug `code|test`, bk-refactor `refactor|test`; `commit` only (not `aborted`/`completed`), max 3
reopens per episode. The entry is `entered_by: "reopen"` with `reason`, recurrence counts and the
history window restart, and fix counters are zeroed, so an earlier review→coding loop is not held
against the follow-up. Loops after the reopen are counted and blocked as usual. A new feature is
still a new episode (opening phase), not a reopen.

### Testing evidence (`/bk-code`, advisory)

`testing` may be satisfied by developer-run test sub-tasks, but the evidence must be recorded. On
`testing → review` the FSM looks for a test-agent/`bk-debugger` dispatch since coding began or a
tests sub-task report with a result line (sub-task in the current batch, or report newer than the
batch's coding start; numbers/tool outcome tokens only, not prose); the finding is stored as
`testing_evidence_result.kind` (`recorded|test_agent_dispatch|test_subtask_report|none`) and
`phase_history[].evidence`. With none, one `[TESTING-WITHOUT-EVIDENCE]` advisory per batch tells
the conductor to dispatch `bk-unit-test-agent` or write
`--set-phase review --field testing_evidence="<report path or note>"`. Never blocks.

### Complexity Routing

| Tier | Pipeline | Post-tasks |
|------|----------|-----------|
| Trivial | plan → code → commit | None |
| Standard | Full pipeline | bk-code-reviewer + bk-unit-test-agent |
| Complex | Full pipeline | bk-code-reviewer + bk-security-auditor + bk-performance-analyzer + bk-unit-test-agent + bk-device-test-agent (mobile kits only) |

---

## `/bk-debug` Transitions

```
(none) → classify → [analyze] → [brainstorm] → code → test → [review] → commit
              ↓                                   ↑
          code → commit  (Trivial shortcut)      |
                                                  |
              analyze → brainstorm (Complex only)─┘
```

| From | To | Required Artifact | Condition |
|------|----|-------------------|-----------|
| (none) | classify | — | — |
| classify | analyze | — | Complexity: Standard/Complex |
| classify | code | — | Complexity: Trivial (skip analyze) |
| analyze | code | Root cause identified | Complexity: Standard |
| analyze | brainstorm | Root cause identified | Complexity: Complex |
| brainstorm | code | Brainstorm + research reports | Complexity: Complex |
| code | test | Fix applied, `impl-{feature}-debug.md` exists | — |
| test | review | Test agents complete | Standard/Complex |
| test | commit | — | Trivial — skip review |
| review | commit | Post-tasks complete | — |
| review | code | Critical findings | Fix loop: mode-aware max cycles |

### Review Mode Fix Loop Limits

| Mode | Max Cycles | Auto-approve Threshold |
|------|------------|----------------------|
| `--auto` | 2 | score >= 9.5, critical == 0 |
| `--review` | 2 | Never (always ask user) |
| `--quick` | 1 | score >= 8.5, critical == 0 |

---

## `/bk-refactor` Transitions

```
(none) → analyze → refactor → test → [fix-loop max 1] → commit
                     ↑                      ↓
                     └── test ──────────────┘ (1 retry only)
```

| From | To | Required Artifact |
|------|----|-------------------|
| (none) | analyze | — |
| analyze | refactor | Refactoring scope identified |
| refactor | test | `impl-{feature}-refactor.md` exists |
| test | commit | Tests pass |
| test | refactor | Fix loop: `refactor_fix_count < 1` AND tests fail |

Fix-loop max 1: 1 automatic retry, then escalate to user.

---

## `/bk-plan` Transitions

```
(none) → planning → completed | aborted
```

One phase for the whole plan run (steps live in `.plan-state.json`). Written at Step 2 so the
plan never runs under the previous workflow's name. Detail: `skills/bk-plan/references/workflow-state.md`.

---

## State Persistence

File: `bk/dev/shared/.workflow-state.json`

Written by the FSM commands (`/bk-code`, `/bk-debug`, `/bk-refactor`, `/bk-plan`) at **every** phase
change. `fsm-guard.cjs` fires on Write/Edit of this path — a command that tracks its progress
only in a per-feature state file (`.plan-state.json`, `.spec-state.json`) gets no transition
validation, no recurrence ladder and no compaction recovery.

`workflow_type` (alias: `command`) is what the guard matches against the transition tables
below. Without it every transition passes through unvalidated.

```json
{
  "workflow_type": "bk-code|bk-debug|bk-refactor|bk-plan",
  "command": "bk-code|bk-debug|bk-refactor|bk-plan",
  "feature": "feature-name-slug",
  "current_phase": "plan|coding|testing|review|commit|escalated|aborted|classify|analyze|brainstorm|planning|completed",
  "phase_history": [{"phase": "", "from_phase": "", "ts": 0, "entered_by": ""}],
  "phase_recurrence_count": {},
  "recurrence_reset_ts": null,
  "batch": 1,
  "quality_fix_count": 0,
  "build_retry_count": 0,
  "test_fix_count": 0,
  "refactor_fix_count": 0,
  "complexity_tier": "Trivial|Standard|Complex",
  "issue_type": "general|build|crash|device|perf",
  "review_mode": "auto|review|quick",
  "dev_agent_id": null,
  "reviewer_agent_id": null,
  "brainstorm_complete": false,
  "research_complete": false,
  "skills_loaded": [],
  "platform": "ios|android|flutter",
  "fix_guidance": null,
  "testing_evidence": "optional (bk-code): report path/note proving tests ran"
}
```

---

## Terminal & Error States

| State | Type | Description |
|-------|------|-------------|
| `commit` | Terminal (success) | Feature committed successfully |
| `escalated` | Terminal (pending) | Fix-loop max exceeded — awaiting user decision |
| `aborted` | Terminal (failure) | User chose to discard work |
| `completed` | Terminal (success) | bk-plan: plan approved |

### Halt flags (set by the harness, cleared only by the user)

| Field | Set by | Meaning |
|-------|--------|---------|
| `global_halt` | `global-kill-switch.cjs` | Red signals whose weighted sum crossed `min_signal_weight` — every guarded tool call is refused |
| `halt_reasons[]` | `global-kill-switch.cjs` | Which signal types tripped it |
| `halt_weight` | `global-kill-switch.cjs` | The weighted sum at the moment of the halt |
| `red_signal_ack_ts` | `--resume`, `--reset-counts` | Signals logged at or before this instant are considered seen and no longer count |
| `halt_override_until` | `global-kill-switch.cjs` | An override grant is open until this instant |
| `halt_override_consumed` | `global-kill-switch.cjs` | Legacy one-shot marker; only gates anything when `override_window_minutes` is 0 |
| `workflow_paused` | `fsm-guard.cjs` | Phase-recurrence hard block — do NOT continue, ask the user. `--resume` clears it and resets the ladder |
| `recurrence_reset_ts` | `fsm-guard.cjs` (batch boundary), `--resume` (from a pause), `--reset-counts` | The recurrence history window counts only `phase_history` entries after this instant |

None of these clear themselves, and no new session resets them. The user clears them with
`node .claude/cli/bk-health/index.cjs --resume`, which also writes `red_signal_ack_ts` and
clears any override grant. **That ack is what makes a resume stick:** the signals that caused
the halt stay in `red-signals.jsonl` afterwards, so without it the next tool call re-read the
same lookback window and halted again within minutes.

Dispatch counts are cleared with `--reset-counts [--agent <name>]`, but that is rarely the
right move now — the cap counts iterations inside `window_minutes` and decays on its own.
It also writes `red_signal_ack_ts`, so the `subagent_cap_exceeded` signal the cap logged when it
blocked cannot re-trigger a global halt on the next dispatch.
Never write any of these fields to false yourself to get past a block; surface the block and
the command to the user.

### Not version controlled

`bk/dev/shared/.workflow-state.json` and `checkpoints/` are per-machine and are not committed
(`bk init` and `bk update` write the rules; `bk doctor` flags any that are tracked). Never
stage them, even when asked to commit "bk state". What is committed is the plan directory,
`bk/dev/{feature}/` with its `.plan-state.json`.

So a plan pulled from another machine or another developer legitimately has no FSM state.
Re-derive the phase from `.plan-state.json` — `skills/bk-code/references/plan-consumption.md`
— rather than treating it as a fresh start.

### State recovery (do not delete the file)

`.workflow-state.json` is backed up to `.workflow-state.json.bak` on every write, and
`checkpoint-save` snapshots it. A read that finds the file corrupt **or missing** recovers
from the backup, then the newest checkpoint, and marks the state `recovered_from_backup` /
`recovered_from_checkpoint`. So deleting the file does not reset a workflow — start a new
episode instead.

### Starting the next workflow (new episode)

`commit`, `aborted` and `completed` have no outgoing edges inside an episode (`commit` has the
reopen path above). The next workflow
starts by writing an **opening phase** — `plan` (bk-code), `classify` (bk-debug), `analyze`
(bk-refactor), `planning` (bk-plan)
— straight over the terminal state; use `bk-health --start <workflow> --feature <slug>`, which does it in one write. `fsm-guard.cjs` recognises that as a new episode and (the
bookkeeping is applied by its PostToolUse half, after the write lands — the guard never changes
the file between your Read and your Write):

- lets it through (`commit → plan` is not an invalid transition, it is a restart);
- starts `phase_history[]` and `phase_recurrence_count{}` from zero, so the previous feature's
  fix loops cannot halt the new one;
- increments `workflow_episode` and records the finished one in `previous_episode`.

The new workflow may be a different one: `bk-code` ending at `commit` followed by `bk-debug`
opening at `classify` is a valid restart. Any *other* phase written out of a terminal state is
still refused — resuming a committed workflow at `review` is a bug, not a restart. The one
non-terminal exception is an in-flight `bk-plan`: a plan writes no code, so another workflow's
opening phase (or `planning` for another feature) replaces it. Never delete
`.workflow-state.json` to get unstuck; write the opening phase.

### Escalation Transitions

| From | To | Condition |
|------|----|-----------|
| review | escalated | `quality_fix_count >= max` AND critical findings remain |
| test | escalated | `test_fix_count >= max` AND tests still fail |
| escalated | commit | User chooses "commit as-is" |
| escalated | aborted | User chooses "abort/discard" |
| escalated | coding | User provides manual fix guidance |

---

## Fix Loop Rules

- Resume dev agent via `Task(resume: dev_agent_id)` with review findings.
- After fixes: selective re-dispatch only affected review agents.
- On max reached, transition to `escalated`: "Fix loop limit. Options: 1) Force continue, 2) Commit as-is, 3) Abort"

---

## On Resume After Compaction

0. If `workflow_paused: true` — the recurrence hard block fired. Do NOT continue;
   AskUserQuestion with the options from the block message.
1. Read `current_phase` and `phase_history[]` from `.workflow-state.json`
2. Resume from `current_phase` — do not re-execute completed phases
3. Check fix-loop counters before quality→coding transitions
4. Verify artifacts exist before proceeding

---

## Validation

Prefer the CLI to move the phase. It applies the same validation and bookkeeping as
`fsm-guard`, so there is no Read+Edit of this file and no "modified since read" retry:

```bash
node .claude/cli/bk-health/index.cjs --set-phase <phase>   # e.g. testing; add --inc quality_fix_count on a fix loop
node .claude/cli/bk-health/index.cjs --batch next           # batch completed: batch N+1 + counts reset — BEFORE the next coding
# First batch: `--set-phase coding` auto-seeds batch=1 when batch is unset (or `--set-phase coding --batch 1`).
```

A refusal prints fsm-guard's own message and changes nothing. The Edit path below remains the
fallback. Before writing `current_phase` by hand:
1. Read current phase from file
2. Check transition table for current command
3. Verify transition is valid
4. Verify required artifact exists

`phase_history[]` and `phase_recurrence_count{}` are appended by `fsm-guard.cjs` on every
accepted transition — read them, do not hand-maintain them. A refused transition is never
recorded, so retrying a blocked write does not make the next decision worse. `fsm-guard`
refuses any Write/Edit that changes `phase_history`, changes `phase_recurrence_count` other
than resetting it to `{}`, or sets `recurrence_reset_ts`; to move the workflow, change only
`current_phase` (plus your own fields).

The ladder counts a phase's entries since the last reset — `phase_recurrence_count` and the
last 6 `phase_history` entries after `recurrence_reset_ts` — and the larger number decides.
The 4th entry blocks with `[REACTIVE-SIGNAL: fix_loop_stuck]` (opening pass + 2 fix loops pass); 5 pauses.
See `reactive-orchestration.md`. Remedies (the user's decision): `bk-health --reset-counts
--force` for a block, `bk-health --resume --force` for a pause — both reset the count and the
window. `BK_HARNESS_RECURRENCE_OVERRIDE=1` only works in a new Claude Code session started
with it.

### Batch loops are not fix loops

`/bk-code` re-enters `coding → testing → review` once per execution batch. On **successful
batch completion**, run `bk-health --batch next` before the next batch's `--set-phase coding` (or both in one call), or write `batch: N+1` together with `phase_recurrence_count: {}` in one write,
leaving `current_phase` unchanged (a non-transition write, so the guard lets it through, and
stamps `recurrence_reset_ts` so the history window restarts too). Without that reset a 4-batch
plan is blocked at batch 4 as if it were stuck. Never reset the counter to get out of a fix
loop — only batch progress earns it, and a reset without `batch: N+1` leaves the window armed.
See `skills/bk-code/references/workflow-state.md`.
