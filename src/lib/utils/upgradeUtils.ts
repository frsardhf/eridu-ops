// upgradeUtils.ts - Pure helpers for upgrade-editor inputs and value display.
import { MAX_EX_SKILL_LEVEL, MAX_SKILL_LEVEL } from '@/lib/constants/gameConstants';
import type { StudentProps } from '@/types/student';
import type { SkillType } from '@/types/upgrade';

export function getSkillMaxLevel(student: StudentProps | undefined, type: SkillType): number {
  if (type === 'Ex') {
    return (
      student?.Skills?.Ex?.Parameters?.[0]?.length ||
      student?.Skills?.Ex?.ExtraSkills?.[0]?.Parameters?.[0]?.length ||
      MAX_EX_SKILL_LEVEL
    );
  }
  return student?.Skills?.[type]?.Parameters?.[0]?.length || MAX_SKILL_LEVEL;
}
export { MAX_POTENTIAL_LEVEL } from '@/lib/constants/gameConstants';

/**
 * Parses a raw string input to an integer.
 * Returns `fallback` when the string is empty or non-numeric.
 */
export function parseEditValue(rawValue: string, fallback: number): number {
  const parsed = parseInt(rawValue, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

/**
 * Creates a keydown handler for number editor inputs.
 * Blocks invalid keys (e, E, +, -, .) and handles Enter (commit) / Escape (cancel).
 */
export function createEditorKeydownHandler(onCommit: () => void, onCancel: () => void) {
  return (event: KeyboardEvent) => {
    if (['e', 'E', '+', '-', '.'].includes(event.key)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      onCommit();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  };
}

/**
 * Clamps a current/target level pair, ensuring target >= current.
 * When isTarget=false, updates current and bumps target up if needed.
 * When isTarget=true, updates target and pulls current down if needed.
 */
export function clampLevelPair(
  newValue: number,
  otherValue: number,
  min: number,
  max: number,
  isTarget: boolean,
): { current: number; target: number } | null {
  if (newValue < min || newValue > max) return null;

  if (isTarget) {
    return {
      current: otherValue > newValue ? newValue : otherValue,
      target: newValue,
    };
  } else {
    return {
      current: newValue,
      target: Math.max(newValue, otherValue),
    };
  }
}

/**
 * Factory returning a current/target update pair. Pure: no Vue reactivity.
 * Wraps clampLevelPair for the update pattern used by SkillSection,
 * PotentialSection, etc.
 */
export function makeCurrentTargetPair(
  getLevels: () => { current: number; target: number },
  onUpdate: (current: number, target: number) => void,
  min: number,
  getMax: () => number,
) {
  return {
    updateCurrent(newValue: number) {
      const result = clampLevelPair(newValue, getLevels().target, min, getMax(), false);
      if (result) onUpdate(result.current, result.target);
    },
    updateTarget(newValue: number) {
      const result = clampLevelPair(newValue, getLevels().current, min, getMax(), true);
      if (result) onUpdate(result.current, result.target);
    },
  };
}

/** Formats value display with current/target highlighting. */
export function formatValueWithTarget(currentValue: number, targetValue: number) {
  if (currentValue === targetValue) {
    return `<span style="color: var(--accent-color)">${currentValue}</span>`;
  } else {
    return `${currentValue}/<span style="color: var(--accent-color)">${targetValue}</span>`;
  }
}

/**
 * Plans XP consumption, spending whole items from largest to smallest, then
 * covering any remaining XP with the smallest available item.
 * Returns consumed counts in the same order as the input items.
 */
export function simulateXpDeduction(
  xpNeeded: number,
  items: Array<{ id: number; xpValue: number; owned: number }>,
): number[] {
  const consumed = items.map(() => 0);
  if (xpNeeded <= 0) return consumed;

  const remainingOwned = items.map((i) => i.owned);
  let remaining = xpNeeded;

  for (let i = 0; i < items.length; i++) {
    if (remaining <= 0) break;
    if (remainingOwned[i] <= 0 || items[i].xpValue <= 0) continue;
    const toUse = Math.min(remainingOwned[i], Math.floor(remaining / items[i].xpValue));
    if (toUse > 0) {
      consumed[i] += toUse;
      remainingOwned[i] -= toUse;
      remaining -= toUse * items[i].xpValue;
    }
  }

  if (remaining > 0) {
    for (let i = items.length - 1; i >= 0; i--) {
      if (remainingOwned[i] > 0 && items[i].xpValue > 0) {
        consumed[i] += 1;
        break;
      }
    }
  }

  return consumed;
}

/**
 * Format skill cost display
 */
export function formatSkillCost(cost: number[], current: number, target: number) {
  if (!cost?.length) return '';
  const currentValue = cost[current - 1] || cost[0];
  const targetValue = cost[target - 1] || cost[0];

  return formatValueWithTarget(currentValue, targetValue);
}
