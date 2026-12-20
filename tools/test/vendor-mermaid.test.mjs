import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLeftOut, loads } from '../vendor-mermaid.mjs';

test('what a Mermaid file loads, statically and when a diagram is drawn', () => {
  const entry = 'import{a}from"./chunks/chunk-AB12.mjs";import"./chunks/chunk-CD34.mjs";' +
    'var k=[{load:()=>import(u("chunks/diagram-pie.mjs")).then(e=>e.pie)}];';
  assert.deepEqual([...loads(entry).static], ['chunk-AB12.mjs', 'chunk-CD34.mjs']);
  assert.deepEqual([...loads(entry).dynamic], ['diagram-pie.mjs']);
  const chunk = 'import{b}from"./chunk-EF56.mjs";const t=()=>import("./diagram-pie-language.mjs");';
  assert.deepEqual([...loads(chunk).static], ['chunk-EF56.mjs']);
  assert.deepEqual([...loads(chunk).dynamic], ['diagram-pie-language.mjs']);
});

test('left out: the listed diagram types, with their parts, and text output', () => {
  assert.equal(isLeftOut('diagram-c4.mjs'), true);
  assert.equal(isLeftOut('diagram-c4-language.mjs'), true);
  assert.equal(isLeftOut('diagram-zenuml.mjs'), true);
  assert.equal(isLeftOut('diagram-flowchart-ascii.mjs'), true);
  assert.equal(isLeftOut('mermaid-ascii-generated-loaders.mjs'), true);
  assert.equal(isLeftOut('diagram-flowchart.mjs'), false);
  assert.equal(isLeftOut('diagram-flowchart-lanes.mjs'), false);
  assert.equal(isLeftOut('chunk-AB12.mjs'), false);
});
