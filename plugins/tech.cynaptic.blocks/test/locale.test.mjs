import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { localeTag } from '../locale.js';

describe('the locale', () => {
  it('takes a BCP 47 tag as it is', () => {
    assert.equal(localeTag('en-US'), 'en-US');
    assert.equal(localeTag('de-DE-u-ca-buddhist'), 'de-DE-u-ca-buddhist');
  });

  it('mends an underscore, as Brink 0.2 can send', () => {
    assert.equal(localeTag('en_US'), 'en-US');
    assert.doesNotThrow(() => new Intl.NumberFormat(localeTag('en_US')));
  });

  it('falls back to the page\'s own for what it cannot read', () => {
    assert.equal(localeTag('en_US@calendar=buddhist'), undefined);
    assert.equal(localeTag(''), undefined);
    assert.equal(localeTag(undefined), undefined);
    assert.doesNotThrow(() => new Intl.NumberFormat(localeTag('???')));
  });
});
