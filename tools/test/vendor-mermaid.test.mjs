import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isLeftOut, loads } from '../vendor-mermaid.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('what a Mermaid file loads, statically and when a diagram is drawn', () => {
  const entry = 'import{a}from"./chunks/chunk-AB12.mjs";import"./chunks/chunk-CD34.mjs";' +
    'var k=[{load:()=>import(u("chunks/diagram-pie.mjs")).then(e=>e.pie)}];';
  assert.deepEqual([...loads(entry).static], ['chunk-AB12.mjs', 'chunk-CD34.mjs']);
  assert.deepEqual([...loads(entry).dynamic], ['diagram-pie.mjs']);
  const chunk = 'import{b}from"./chunk-EF56.mjs";const t=()=>import("./diagram-pie-language.mjs");';
  assert.deepEqual([...loads(chunk).static], ['chunk-EF56.mjs']);
  assert.deepEqual([...loads(chunk).dynamic], ['diagram-pie-language.mjs']);
});

test('left out: only the text (ASCII) output, never a diagram type', () => {
  assert.equal(isLeftOut('diagram-flowchart-ascii.mjs'), true);
  assert.equal(isLeftOut('mermaid-ascii-generated-loaders.mjs'), true);
  for (const file of ['diagram-c4.mjs', 'diagram-c4-language.mjs', 'diagram-zenuml.mjs', 'diagram-usecase.mjs', 'diagram-json.mjs',
    'diagram-flowchart.mjs', 'diagram-flowchart-lanes.mjs', 'chunk-AB12.mjs']) {
    assert.equal(isLeftOut(file), false, file);
  }
});

test('the plugin\'s copy holds every diagram type Mermaid loads', async () => {
  const folder = path.join(repoRoot, 'plugins', 'tech.cynaptic.mermaid', 'mermaid');
  const held = new Set(await readdir(path.join(folder, 'chunks')));
  const diagrams = [...loads(await readFile(path.join(folder, 'mermaid.esm.min.mjs'), 'utf8')).dynamic]
    .filter((file) => file.startsWith('diagram-') && !isLeftOut(file));
  assert.ok(diagrams.length > 20, `only ${diagrams.length} diagram types`);
  for (const type of ['c4', 'zenuml', 'usecase', 'json']) assert.ok(diagrams.includes(`diagram-${type}.mjs`), type);
  for (const file of diagrams) assert.ok(held.has(file), `${file} is missing`);
});
