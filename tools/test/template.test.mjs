/**
 * Tests for tools/lib/template.mjs, the Mustache subset publishing fills brink-www's page
 * templates with.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { escapeHTML, render } from '../lib/template.mjs';

describe('templates', () => {
  test('values are filled in, escaped', () => {
    assert.equal(render('<p title="{{a}}">{{b}} {{n}}</p>', { a: '"x" & \'y\'', b: '<b>', n: 2 }),
      '<p title="&quot;x&quot; &amp; &#39;y&#39;">&lt;b&gt; 2</p>');
    assert.equal(escapeHTML('a < b'), 'a &lt; b');
  });

  test('a dotted name reaches into an object', () => {
    assert.equal(render('{{pulled.reason}}', { pulled: { reason: 'Broken.' } }), 'Broken.');
  });

  test('a list repeats its section, with each item\'s values and the outer ones in reach', () => {
    const values = { site: 'Brink', plugins: [{ name: 'Clock' }, { name: 'Timer' }] };
    assert.equal(render('{{#plugins}}[{{name}} in {{site}}]{{/plugins}}', values), '[Clock in Brink][Timer in Brink]');
  });

  test('a section shows for an object, true, text and numbers; an inverted one for the rest', () => {
    const template = '{{#v}}yes{{/v}}{{^v}}no{{/v}}';
    for (const value of [{}, true, 'text', 0, 1, [1]]) assert.equal(render(template, { v: value }), 'yes', JSON.stringify(value));
    for (const value of [null, false, '', []]) assert.equal(render(template, { v: value }), 'no', JSON.stringify(value));
    assert.equal(render('{{#pulled}}{{reason}}{{/pulled}}', { pulled: { reason: 'Why.' } }), 'Why.');
  });

  test('a line holding only a section tag or a note is left out whole', () => {
    const list = '<ul>\n  {{! one per item }}\n  {{#items}}\n  <li>{{name}}</li>\n  {{/items}}\n</ul>\n';
    assert.equal(render(list, { items: [{ name: 'a' }, { name: 'b' }] }), '<ul>\n  <li>a</li>\n  <li>b</li>\n</ul>\n');
    assert.equal(render('a {{#v}}b{{/v}} c\n', { v: true }), 'a b c\n');
  });

  test('a note spanning lines is left out', () => {
    assert.equal(render('{{! a note\n    on two lines }}\n<!doctype html>\n', {}), '<!doctype html>\n');
  });

  test('a name the values don\'t have is an error, with the template\'s name and line', () => {
    assert.throws(() => render('<p>\n{{nmae}}</p>', { name: 'x' }, 'plugin.html'), /^Error: plugin.html:2: \{\{nmae\}\} isn't one of the values/);
    assert.throws(() => render('{{pulled.why}}', { pulled: { reason: 'x' } }), /isn't one of the values/);
    assert.throws(() => render('{{.}}', {}), /"\{\{\.\}\}" isn't a name/);
  });

  test('a section left open or closed wrongly is an error', () => {
    assert.throws(() => render('{{#a}}x', { a: true }, 't.html'), /t.html:1: \{\{#a\}\} is never closed/);
    assert.throws(() => render('{{#a}}{{/b}}', { a: true }), /doesn't close \{\{#a\}\}/);
    assert.throws(() => render('{{/a}}', { a: true }), /doesn't close a section/);
  });

  test('an object or null can\'t be written as a value', () => {
    assert.throws(() => render('{{pulled}}', { pulled: null }), /is null; use it as a section/);
    assert.throws(() => render('{{pulled}}', { pulled: { reason: 'x' } }), /is not text/);
  });
});
