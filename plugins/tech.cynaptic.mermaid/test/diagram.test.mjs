import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  SAMPLE,
  errorText,
  fileName,
  leftOutMessage,
  leftOutType,
  parseState,
  readStored,
  stateText,
  storageKey,
  titleOf,
  typeWord,
} from '../diagram.js';

describe('the tab\'s state', () => {
  test('round-trips its diagram ID and view', () => {
    const state = { id: 'abc', view: 'diagram' };
    assert.deepEqual(parseState(stateText(state)), state);
  });

  test('a new tab, or a state that isn\'t ours, is null', () => {
    assert.equal(parseState(null), null);
    assert.equal(parseState(''), null);
    assert.equal(parseState('not json'), null);
    assert.equal(parseState('{"view":"code"}'), null);
    assert.equal(parseState('{"id":""}'), null);
  });

  test('an unknown view falls back to both', () => {
    assert.deepEqual(parseState('{"id":"x","view":"sideways"}'), { id: 'x', view: 'both' });
  });

  test('stays well under Brink\'s 4 KB', () => {
    assert.ok(stateText({ id: crypto.randomUUID(), view: 'both' }).length < 100);
  });
});

describe('storage', () => {
  test('each diagram has its own key', () => {
    assert.equal(storageKey('abc'), 'diagram/abc');
  });

  test('a stored diagram needs its text', () => {
    assert.deepEqual(readStored({ source: 'pie', updated: 5 }), { source: 'pie', updated: 5 });
    assert.deepEqual(readStored({ source: '' }), { source: '', updated: 0 });
    assert.equal(readStored(null), null);
    assert.equal(readStored({ text: 'pie' }), null);
    assert.equal(readStored('pie'), null);
  });
});

describe('the title', () => {
  test('from front matter', () => {
    assert.equal(titleOf('---\ntitle: Release flow\n---\nflowchart LR\n  a --> b'), 'Release flow');
    assert.equal(titleOf('---\nconfig:\n  theme: forest\ntitle: "Quoted"\n---\npie'), 'Quoted');
  });

  test('from a title line in the body', () => {
    assert.equal(titleOf('pie title Pets\n  "Dogs" : 4'), 'Pets');
    assert.equal(titleOf('gantt\n  title Launch plan\n  dateFormat YYYY-MM-DD'), 'Launch plan');
    assert.equal(titleOf('%% a comment\njourney\n  title My day'), 'My day');
  });

  test('none when there isn\'t one', () => {
    assert.equal(titleOf(SAMPLE), null);
    assert.equal(titleOf(''), null);
  });
});

describe('diagram types', () => {
  test('the first word after front matter and comments', () => {
    assert.equal(typeWord(SAMPLE), 'flowchart');
    assert.equal(typeWord('---\ntitle: x\n---\n%% note\n\nsequenceDiagram\n  a->>b: hi'), 'sequenceDiagram');
    assert.equal(typeWord('classDiagram{'), 'classDiagram');
  });

  test('the types Brink\'s copy leaves out are named', () => {
    assert.equal(leftOutType('C4Context\n  Person(a, "A")'), 'C4');
    assert.equal(leftOutType('C4Deployment'), 'C4');
    assert.equal(leftOutType('zenuml\n  A.b()'), 'ZenUML');
    assert.equal(leftOutType('usecase-beta\n  actor a'), 'use case');
    assert.equal(leftOutType('json\n{"a": 1}'), 'JSON and YAML');
    assert.equal(leftOutType('yaml'), 'JSON and YAML');
    assert.match(leftOutMessage('C4'), /leaves out C4 diagrams/);
  });

  test('every other type is drawn', () => {
    for (const source of [SAMPLE, 'sequenceDiagram', 'gantt', 'pie', 'mindmap', 'gitGraph', 'architecture-beta', 'C4ish']) {
      assert.equal(leftOutType(source), null, source);
    }
  });
});

describe('errors and file names', () => {
  test('Mermaid\'s error as it is, without blank lines, and kept short', () => {
    const message = 'Error at line 2, column 9: Expected a node id\n2 |   A -->\n  |         ^\n\nExpected: a node id\n';
    assert.equal(errorText(new Error(message)), 'Error at line 2, column 9: Expected a node id\n2 |   A -->\n  |         ^\nExpected: a node id');
    assert.ok(errorText(new Error('x'.repeat(1000))).length <= 300);
    assert.equal(errorText(undefined), 'Mermaid couldn’t draw this.');
  });

  test('file names from the title, safe for Finder', () => {
    assert.equal(fileName('Release flow', 'svg'), 'Release flow.svg');
    assert.equal(fileName('a/b: c', 'png'), 'a b c.png');
    assert.equal(fileName(null, 'png'), 'Diagram.png');
    assert.equal(fileName('   ', 'svg'), 'Diagram.svg');
  });
});
