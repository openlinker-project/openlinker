import { describe, expect, it } from 'vitest';
import type { DisplayStatus } from '../api/display-status.types';
import { labelCardKind } from './label-card-kind';

const held: DisplayStatus = { kind: 'hold', reason: 'held' };
const ready: DisplayStatus = { kind: 'todo', reason: 'label-ready' };
const sent: DisplayStatus = { kind: 'sent', reason: 'handed-over' };

describe('labelCardKind', () => {
  it('should stop a card whose parcel has not left, and only then', () => {
    expect(labelCardKind('generated', held, ready)).toBe('hold');
    expect(labelCardKind('none', { kind: 'bad', reason: 'copy-failed' }, null)).toBe('bad');
    expect(labelCardKind('dispatched', held, sent)).toBe('sent');
  });

  it('should say cancelled at every stage, and nothing for a route state', () => {
    expect(labelCardKind('dispatched', { kind: 'off', reason: 'cancelled' }, sent)).toBe('off');
    expect(labelCardKind('unmapped', held, null)).toBeNull();
  });

  it('should be "to send" when there is no parcel yet', () => {
    expect(labelCardKind('none', { kind: 'todo', reason: 'no-label' }, null)).toBe('todo');
  });
});
