import { describe, expect, it } from 'vitest';
import { describeChange } from './ActivityTimeline.js';

describe('describeChange', () => {
  it('describes metadata changes, keeping a key that contains a colon whole', () => {
    expect(describeChange({ field: 'metadata', oldValue: null, newValue: 'loop:owner=a=b' })).toBe(
      'set metadata loop:owner to a=b',
    );
    expect(describeChange({ field: 'metadata', oldValue: 'loop:owner=a', newValue: null })).toBe(
      'removed metadata loop:owner',
    );
  });

  it('describes edits to a project’s Done when checks', () => {
    expect(
      describeChange({
        field: 'doneWhen',
        oldValue: '[]',
        newValue: '[{"text":"Pilot complete","met":true}]',
      }),
    ).toBe('updated Done when checks');
  });

  it('describes a project marked done and reopened', () => {
    expect(describeChange({ field: 'done', oldValue: 'false', newValue: 'true' })).toBe(
      'marked this done',
    );
    expect(describeChange({ field: 'done', oldValue: 'true', newValue: 'false' })).toBe(
      'reopened this',
    );
  });

  it('describes an append to the description', () => {
    expect(describeChange({ field: 'descriptionAppended', oldValue: null, newValue: 'x' })).toBe(
      'added to the description',
    );
  });
});
