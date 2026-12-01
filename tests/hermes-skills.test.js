#!/usr/bin/env node
// The Hermes skill package (.hermes/skills/) is generated from skills/ by
// scripts/build-hermes-skills.js. These tests fail if the committed copies are
// stale (ruleset drift), if a description breaks Hermes's one-line <60 rule, or if a
// shipped skill points at a skill the package leaves out or teaches its workflow.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { NAMES, render, outPath, HERMES_DESCRIPTIONS, HERMES_EXCLUDED, dropExcluded, rewriteForHermes } = require('../scripts/build-hermes-skills');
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
    assert.ok(onDisk.endsWith(rewriteForHermes(name, dropExcluded(name, sourceBody(name)))), 'body drifted from skills/' + name);
  });

  test(`${name}: never mentions a skill the Hermes package leaves out, or its terms`, () => {
    const onDisk = fs.readFileSync(outPath(name), 'utf8');
    for (const [ex, { terms = [] }] of Object.entries(HERMES_EXCLUDED)) {
      for (const word of [ex, ...terms]) assert.ok(!new RegExp(`\\b${word}\\b`, 'i').test(onDisk), `${name} mentions ${word}`);
    }
  });

  test(`${name}: description is one line under 60 chars`, () => {
    const d = HERMES_DESCRIPTIONS[name];
    assert.ok(d.length <= 60 && !d.includes('\n'), 'description too long or multiline');
  });
}

test('a "Guards:" pointer to an excluded skill is dropped from the Hermes copy', () => {
  assert.equal(dropExcluded('t', 'Keep this. Guards: `honey-gain`.'), 'Keep this.');
});

test("the bullet teaching an excluded skill's workflow is dropped with its continuation lines", () => {
  const { bullet } = HERMES_EXCLUDED['honey-px'];
  const body = `- keep one\n${bullet} Read pages\n  via the export tool.\n- keep two`;
  assert.equal(dropExcluded('t', body), '- keep one\n- keep two');
});

test('any other mention of an excluded skill or its terms fails the build', () => {
  assert.throws(() => dropExcluded('t', 'Run honey-gain first.'), /mentions honey-gain/);
  assert.throws(() => dropExcluded('t', 'Run npx pxpipe-proxy export.'), /mentions pxpipe/);
});

test('the Hermes honey skill names only commands that run there', () => {
  const body = fs.readFileSync(outPath('honey'), 'utf8');
  assert.ok(!/\beson (stash|retrieve|crush)\b/.test(body), 'an eson CLI command is not on PATH under Hermes');
  assert.match(body, /node <plugin root>\/bin\/eso\.js stash/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', '.hermes', 'bin', 'eso.js')), 'the command the skill names ships');
});

test('a rewrite whose source text drifted fails the build', () => {
  assert.throws(() => rewriteForHermes('honey', 'no such text'), /expected .* once, found 0/);
});
