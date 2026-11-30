#!/usr/bin/env node
// Generate the Hermes Agent skill package (.hermes/skills/) from the canonical
// skills/. Hermes (NousResearch/hermes-agent) reads the portable SKILL.md
// standard from the Hermes home's skills/, requiring `name`, `description`, `version`
// frontmatter with descriptions kept to one line under 60 chars. The body is
// copied verbatim from skills/<name>/SKILL.md (via build-openclaw-skills) so the
// ruleset never drifts; only the frontmatter is rewritten.
//
// Run:  node scripts/build-hermes-skills.js
// tests/hermes-skills.test.js fails if the committed copies are stale.

const fs = require('fs');
const path = require('path');
const { NAMES: ALL_NAMES, sourceBody } = require('./build-openclaw-skills');

const ROOT = path.join(__dirname, '..');
const VERSION = require('../package.json').version;

const HERMES_DESCRIPTIONS = {
  'honey': 'Write less code and say less about it. Cuts token cost.',
  'honey-review': 'Review a diff for over-engineering; terse delete-list.',
  'honey-design': 'Same pixels, fewer tokens: dense CSS for user-facing UI.',
  'honey-debt': 'Harvest honey shortcut markers into a debt ledger.',
  'honey-ccr': 'Compress-cache-retrieve huge array tool output.',
  'honey-px': 'Read huge read-only text as PNG pages; big input cut.',
  'honey-compress': 'Rewrite context files terse to cut per-session tokens.',
  'honey-hive': 'Delegate search/review to subagents; compressed returns.',
  'honey-memory': 'Per-project persistent memory files indexed in MEMORY.md.',
  'honey-loop': 'Cost discipline for recurring loop runs.',
  'honey-superpowers': 'Inject Honey levers into dispatched subagent prompts.',
  'honey-eco': 'Session output tokens and CO2 estimate; Honey savings.',
};

// Skills that cannot work from a Hermes install, with the reason. They are left out of
// the package instead of shipping instructions that fail.
const HERMES_EXCLUDED = {
  'honey-gain': 'recomputes bench/results/, which only a repo checkout has',
  'honey-px': 'assumes the agent reads a PNG page with its file-read tool; Hermes reads images ' +
    'through a separate vision tool, and on Hermes the rendered text was misread',
};
const NAMES = ALL_NAMES.filter((name) => !(name in HERMES_EXCLUDED));

// A kept skill may point at an excluded one ("Guards: `honey-px`."). Such a pointer is
// dropped from the Hermes copy; any other mention of an excluded skill fails the build,
// so the package never sends the agent to a skill it does not ship.
function dropExcludedPointers(name, body) {
  let out = body;
  for (const ex of Object.keys(HERMES_EXCLUDED)) {
    out = out.split(` Guards: \`${ex}\`.`).join('');
    if (new RegExp(`\\b${ex}\\b`).test(out)) {
      throw new Error(`${name} mentions ${ex}, which the Hermes package excludes: ${HERMES_EXCLUDED[ex]}`);
    }
  }
  return out;
}

function render(name) {
  const desc = HERMES_DESCRIPTIONS[name];
  if (!desc) throw new Error(`no Hermes description for ${name}`);
  if (desc.length > 60 || desc.includes('\n') || desc.includes('"')) {
    throw new Error(`description for ${name} must be one line, no quotes, under 60 chars`);
  }
  const frontmatter =
    `---\nname: ${name}\ndescription: "${desc}"\nversion: ${VERSION}\n` +
    `author: GreenPT\nlicense: MIT\nmetadata:\n  hermes:\n    tags: [token-efficiency, coding]\n---\n`;
  return frontmatter + dropExcludedPointers(name, sourceBody(name));
}

function outPath(name) {
  return path.join(ROOT, '.hermes', 'skills', name, 'SKILL.md');
}

// .hermes/ is also a Hermes plugin root: `hermes plugins install
// Green-PT/honey-for-devs/.hermes` loads the hand-written .hermes/__init__.py with
// this manifest. Like plugins/honey/ for Codex, it carries the files its skills
// and its always-on section read, so a subdirectory install is self-contained.
function pluginManifest() {
  return (
    `name: honey\nversion: ${VERSION}\n` +
    'description: "Honey always-on: compact directive in every session prompt, /honey levels, the Honey skills."\n' +
    'author: GreenPT\nlicense: MIT\nhomepage: https://github.com/Green-PT/honey-for-devs\n' +
    'kind: standalone\nprovides_hooks:\n  - pre_llm_call\n  - transform_terminal_output\n'
  );
}

const PLUGIN_COPIES = [
  ['skills/honey-chat/COMPACT.md', 'COMPACT.md'],
  ['bin/check.js', 'bin/check.js'],
  // honey-ccr: the eson CLI, and the entry-time GC the terminal-output hook runs
  ['bin/eso.js', 'bin/eso.js'],
  ['eso/index.js', 'eso/index.js'],
  ['eso/ccr.js', 'eso/ccr.js'],
  ['hooks/logcompress.js', 'hooks/logcompress.js'],
  ['hooks/logcompress-entry.js', 'hooks/logcompress-entry.js'],
  ['hooks/logcompress-cli.js', 'hooks/logcompress-cli.js'],
  // honey-hive: the crew briefs, passed as the context of a Hermes subagent
  ['agents/hive-scout.md', 'agents/hive-scout.md'],
  ['agents/hive-reviewer.md', 'agents/hive-reviewer.md'],
  // honey-eco: the session report, the estimator it reuses with its factor table, and the mode reader
  ['scripts/eco-session.js', 'scripts/eco-session.js'],
  ['hooks/eco.js', 'hooks/eco.js'],
  ['hooks/eco-config.json', 'hooks/eco-config.json'],
  ['hooks/honey-state.js', 'hooks/honey-state.js'],
];

module.exports = { HERMES_DESCRIPTIONS, HERMES_EXCLUDED, NAMES, render, outPath, pluginManifest, PLUGIN_COPIES, dropExcludedPointers };

if (require.main === module) {
  const write = (rel, text) => {
    const p = path.join(ROOT, '.hermes', rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
    console.log('wrote', path.relative(ROOT, p).replace(/\\/g, '/'));
  };
  for (const name of NAMES) write(path.join('skills', name, 'SKILL.md'), render(name));
  for (const name of Object.keys(HERMES_EXCLUDED)) fs.rmSync(path.dirname(outPath(name)), { recursive: true, force: true });
  write('plugin.yaml', pluginManifest());
  for (const [src, dest] of PLUGIN_COPIES) write(dest, fs.readFileSync(path.join(ROOT, src)));
}
