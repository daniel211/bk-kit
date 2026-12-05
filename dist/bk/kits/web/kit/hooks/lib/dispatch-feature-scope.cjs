// dispatch-feature-scope.cjs - Is this Agent dispatch part of the workflow in the shared state?
//
// bk/dev/shared/.workflow-state.json is one file for every session in the repo, so its
// `feature` is only the dispatch's feature when that workflow is in flight and the prompt
// is not about some other feature. delegation-enforcer used to assume it always was.

'use strict';

// Fallback mirrors fsm-phase-transition's set, so a broken require cannot crash the hook.
let TERMINAL_PHASES = new Set(['commit', 'aborted', 'completed']);
try { ({ TERMINAL_PHASES } = require('./fsm-phase-transition.cjs')); } catch { /* fallback */ }

// Feature / plan-dir references a prompt can carry: bk/dev/<x>/, .claude/worktrees/<x>,
// "feature: <x>". bk/dev/shared/ is the common reports dir, not a feature.
const FEATURE_REF_PATTERNS = [
  /bk\/dev\/([\w.-]+)(?=[\/\s]|$)/g,
  /\.claude\/worktrees\/([\w.-]+)/g,
  /\bfeature:\s*`?([\w.-]+)/gi
];

/** Feature names the prompt refers to, lower-cased, `shared` excluded. */
function namedFeatures(prompt) {
  const names = new Set();
  for (const re of FEATURE_REF_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(prompt)) !== null) {
      const name = m[1].toLowerCase();
      if (name !== 'shared') names.add(name);
    }
  }
  return names;
}

/**
 * @param {{ feature: string|null, phase: string|null, prompt: string }} args
 * @returns {{ namesOwn: boolean, namesOther: boolean, inFlight: boolean,
 *             warnMissingRef: boolean, injectOutput: boolean }}
 */
function dispatchFeatureScope({ feature, phase, prompt }) {
  const text = prompt || '';
  const own = feature ? String(feature).toLowerCase() : '';
  const namesOwn = !!own && text.toLowerCase().includes(own);
  const namesOther = [...namedFeatures(text)].some(n => n !== own);
  const inFlight = !!phase && !TERMINAL_PHASES.has(phase);
  return {
    namesOwn,
    namesOther,
    inFlight,
    // Only a dispatch that belongs to the in-flight workflow can be missing its reference.
    warnMissingRef: !!own && inFlight && !namesOwn && !namesOther,
    // The report is named after the state feature, so only when the dispatch is for it.
    injectOutput: !!own && (namesOwn || (inFlight && !namesOther))
  };
}

module.exports = { dispatchFeatureScope, namedFeatures };
