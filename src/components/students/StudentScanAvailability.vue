<script setup lang="ts">
import { computed } from 'vue';
import { $t } from '@/locales';
import {
  isScanUpgradeReady,
  type StudentScanAvailabilityData,
  type StudentScanUpgrade,
} from '@/lib/utils/studentAvailabilityUtils';
import StudentScanAvailabilityIcon from './StudentScanAvailabilityIcon.vue';

const props = defineProps<{
  availability?: StudentScanAvailabilityData;
  currentFourthGearTier?: number;
  currentGrade?: number;
  compact?: boolean;
}>();

const upgrades = ['unlockMystic', 'fourthGear', 'weaponUpgrade'] as const;

function upgradeLabel(upgrade: StudentScanUpgrade): string {
  if (upgrade === 'unlockMystic') return $t('studentScan.unlockMystic');
  if (upgrade === 'fourthGear') return $t('studentScan.fourthGearAvailable');
  const next = props.availability?.weaponUpgrade;
  if (typeof next !== 'number') return '';
  return next === 1
    ? $t('studentScan.equipWeaponReady')
    : $t('studentScan.weaponBreakthroughReady', { from: next - 1, to: next });
}

function observedDate(field: StudentScanUpgrade): string {
  const availability = props.availability;
  const date = new Date(availability?.fieldObservedAt?.[field] ?? availability?.observedAt ?? '');
  return Number.isFinite(date.valueOf())
    ? $t('studentScan.observedAt', {
        date: new Intl.DateTimeFormat(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(date),
      })
    : '';
}

const updates = computed(() =>
  upgrades
    .filter((upgrade) =>
      isScanUpgradeReady(
        upgrade,
        props.availability,
        props.currentFourthGearTier,
        props.currentGrade,
      ),
    )
    .map((upgrade) => ({
      upgrade,
      label: upgradeLabel(upgrade),
      observed: observedDate(upgrade),
    })),
);

const observed = computed(() => {
  const date = updates.value[0]?.observed ?? '';
  return updates.value.every((update) => update.observed === date) ? date : '';
});
</script>

<template>
  <div
    v-if="updates.length"
    class="scan-availability"
    :class="{ 'scan-availability--compact': compact }"
  >
    <div v-if="!compact" class="scan-availability-heading">
      <strong>{{ $t('studentScan.availabilityTitle') }}</strong>
      <span v-if="observed">{{ observed }}</span>
    </div>
    <ul class="scan-availability-list">
      <li v-for="update in updates" :key="update.upgrade">
        <span
          class="scan-availability-icon"
          :class="{ 'scan-availability-icon--weapon': update.upgrade === 'weaponUpgrade' }"
          :role="compact ? 'img' : undefined"
          :aria-label="compact ? update.label : undefined"
          :aria-hidden="compact ? undefined : true"
          :title="compact ? [update.label, update.observed].filter(Boolean).join('\n') : undefined"
        >
          <StudentScanAvailabilityIcon :upgrade="update.upgrade" />
        </span>
        <template v-if="!compact">
          <span>{{ update.label }}</span>
          <span v-if="!observed && update.observed" class="scan-availability-date">{{
            update.observed
          }}</span>
        </template>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.scan-availability {
  display: grid;
  gap: 0.45rem;
  color: var(--text-primary);
}

.scan-availability--compact {
  grid-area: indicator;
  align-self: start;
  justify-self: start;
  margin-top: 0.25rem;
}

.scan-availability-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.25rem 0.75rem;
  font-size: 0.82rem;
}

.scan-availability-heading span,
.scan-availability-date {
  color: var(--text-secondary);
  font-size: 0.75rem;
}

.scan-availability-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  list-style: none;
  padding: 0;
  margin: 0;
}

.scan-availability-list li {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.8rem;
}

.scan-availability:not(.scan-availability--compact) li {
  padding: 0.3rem 0.55rem;
  border-radius: 0.4rem;
  border: 1px solid var(--border-color);
  background: var(--background-secondary);
}

.scan-availability-icon {
  display: inline-grid;
  place-items: center;
  width: 1.1rem;
  height: 1.1rem;
  flex: none;
  border-radius: 0.3rem;
  color: #302100;
  background: #ffc84b;
  box-shadow:
    0 0 0 1px #392a08,
    0 1px 3px #291b0740;
}

.scan-availability-icon svg {
  display: block;
  width: 0.75rem;
  height: 0.75rem;
}

.scan-availability-icon--weapon {
  color: #082e4d;
  background: var(--color-grade-blue);
  box-shadow:
    0 0 0 1px #174a6b,
    0 1px 3px #07324d40;
}
</style>
