import { describe, expect, it } from 'vitest';
import { editionSlots, slotName } from '../src/renderer/src/lib/format';

// Local times throughout: deliveries are set by the reader's own clock.
const at = (day: number, hour: number, minute = 0): number => new Date(2026, 11, day, hour, minute).getTime();

describe('edition slots', () => {
  it('names the edition most recently due and the next to come', () => {
    const { due, coming } = editionSlots(at(20, 9), '07:00', '17:00');
    expect(due[0]).toMatchObject({ part: 'morning', at: at(20, 7) / 1000 });
    expect(due[1]).toMatchObject({ part: 'evening', at: at(19, 17) / 1000 });
    expect(coming[0]).toMatchObject({ part: 'evening', at: at(20, 17) / 1000 });
    expect(slotName(coming[1], at(20, 9))).toBe('Tomorrow morning');
    expect(slotName(due[0], at(20, 9))).toBe('This morning');
    expect(slotName(due[1], at(20, 9))).toBe('Yesterday evening');
    expect(slotName(due[3], at(20, 9))).toMatch(/^Friday evening$/);
  });

  it('before the morning edition, the latest is still yesterday evening', () => {
    const { due, coming } = editionSlots(at(20, 6, 30), '07:00', '17:00');
    expect(due[0].at).toBe(at(19, 17) / 1000);
    expect(coming[0].at).toBe(at(20, 7) / 1000);
  });

  it('reaches back a week', () => {
    const { due } = editionSlots(at(20, 18), '07:00', '17:00');
    expect(due).toHaveLength(14);
    expect(due[0].at).toBe(at(20, 17) / 1000);
    expect(due[13].at).toBe(at(14, 7) / 1000);
  });
});
