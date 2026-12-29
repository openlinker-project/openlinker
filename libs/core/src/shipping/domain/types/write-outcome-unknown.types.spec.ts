import { isWriteOutcomeUnknown } from './write-outcome-unknown.types';

describe('isWriteOutcomeUnknown', () => {
  const unknownWrite = Object.assign(new Error('socket hang up'), { writeOutcomeUnknown: true });

  it('should recognise an error that says so, however deep in the cause chain', () => {
    expect(isWriteOutcomeUnknown(unknownWrite)).toBe(true);
    expect(
      isWriteOutcomeUnknown(
        new Error('outer', { cause: new Error('mid', { cause: unknownWrite }) })
      )
    ).toBe(true);
  });

  it('should answer false for an ordinary error, a non-error and a wrong flag', () => {
    expect(isWriteOutcomeUnknown(new Error('refused'))).toBe(false);
    expect(isWriteOutcomeUnknown(undefined)).toBe(false);
    expect(isWriteOutcomeUnknown('boom')).toBe(false);
    expect(isWriteOutcomeUnknown({ writeOutcomeUnknown: 'yes' })).toBe(false);
  });

  it('should end on a circular cause chain', () => {
    const loop: Error & { cause?: unknown } = new Error('loop');
    loop.cause = loop;
    expect(isWriteOutcomeUnknown(loop)).toBe(false);
  });
});
