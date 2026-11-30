#!/usr/bin/env node
// The Hermes skill package (.hermes/skills/) is generated from skills/ by
// scripts/build-hermes-skills.js. These tests fail if the committed copies are
// stale (ruleset drift), if a description breaks Hermes's one-line <60 rule, or if a
// shipped skill points at a skill the package leaves out.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { NAMES, render, outPath, HERMES_DESCRIPTIONS, HERMES_EXCLUDED, dropExcludedPointers } = require('../scripts/build-hermes-skills');
const { sourceBody } = require('../scripts/build-openclaw-skills');

for (const name of Object.keys(HERMES_EXCLUDED)) {
  test(`${name}: left out of the Hermes package`, () => {
    assert.ok(!NAMES.includes(name));
    assert.ok(!fs.existsSync(outPath(name)), 'stale — run: node scripts/build-hermes-skills.js');
  });
}

for (const name of NAMES) {
  test(`${name}: committed Hermes skill matches the generator`, () => {
    const onDisk = fs.readFileSync(outPath(name), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(onDisk, render(name), 'stale — run: node scripts/build-hermes-skills.js');
  });

  test(`${name}: body is the canonical skills/${name} body, minus pointers to excluded skills`, () => {
    const onDisk = fs.readFileSync(outPath(name), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(onDisk.endsWith(dropExcludedPointers(name, sourceBody(name))), 'body drifted from skills/' + name);
  });

  test(`${name}: never mentions a skill the Hermes package leaves out`, () => {
    const onDisk = fs.readFileSync(outPath(name), 'utf8');
    for (const ex of Object.keys(HERMES_EXCLUDED)) assert.ok(!new RegExp(`\\b${ex}\\b`).test(onDisk), `${name} mentions ${ex}`);
  });

  test(`${name}: description is one line under 60 chars`, () => {
    const d = HERMES_DESCRIPTIONS[name];
    assert.ok(d.length <= 60 && !d.includes('\n'), 'description too long or multiline');
  });
}

test('a "Guards:" pointer to an excluded skill is dropped from the Hermes copy', () => {
  const ex = Object.keys(HERMES_EXCLUDED)[0];
  assert.equal(dropExcludedPointers('t', `Keep this. Guards: \`${ex}\`.`), 'Keep this.');
});

test('any other mention of an excluded skill fails the build', () => {
  const ex = Object.keys(HERMES_EXCLUDED)[0];
  assert.throws(() => dropExcludedPointers('t', `Run ${ex} first.`), new RegExp(`mentions ${ex}`));
});
