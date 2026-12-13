import { describe, expect, it } from 'vitest';
import { Kind } from 'graphql';
import { DateTimeScalar } from './scalars.js';

const ISO = '2026-01-02T03:04:05.000Z';

describe('DateTimeScalar', () => {
  it('coerces a Date to an ISO string', () => {
    expect(DateTimeScalar.coerceOutputValue(new Date(ISO))).toBe(ISO);
  });

  it('rejects a non-Date output value', () => {
    expect(() => DateTimeScalar.coerceOutputValue(ISO)).toThrow(TypeError);
  });

  it('coerces a variable value to a Date', () => {
    expect(DateTimeScalar.coerceInputValue(ISO)).toEqual(new Date(ISO));
  });

  it('rejects an invalid variable value', () => {
    expect(() => DateTimeScalar.coerceInputValue('not a date')).toThrow(TypeError);
    expect(() => DateTimeScalar.coerceInputValue(42)).toThrow(TypeError);
  });

  it('coerces a string literal to a Date', () => {
    expect(DateTimeScalar.coerceInputLiteral?.({ kind: Kind.STRING, value: ISO })).toEqual(
      new Date(ISO),
    );
  });

  it('rejects a non-string literal', () => {
    expect(() => DateTimeScalar.coerceInputLiteral?.({ kind: Kind.INT, value: '42' })).toThrow(
      TypeError,
    );
  });
});
