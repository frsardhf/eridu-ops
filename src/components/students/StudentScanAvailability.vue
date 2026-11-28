<script setup lang="ts">
import { computed } from 'vue';
import { $t } from '@/locales';
import type { FormRecord } from '@/lib/db/database';

const props = defineProps<{
  availability?: NonNullable<FormRecord['scanObservation']>['availability'];
  currentFourthGearTier?: number;
  compact?: boolean;
}>();

function observedDate(field: 'unlockMystic' | 'fourthGear'): string {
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

const updates = computed(() => {
  const items: Array<{ label: string; icon: 'mystic' | 'fourthGear'; observed: string }> = [];
  if (props.availability?.unlockMystic) {
    items.push({
      label: $t('studentScan.unlockMystic'),
      icon: 'mystic',
      observed: observedDate('unlockMystic'),
    });
  }
  if (props.availability?.fourthGear === 'available' && !props.currentFourthGearTier) {
    items.push({
      label: $t('studentScan.fourthGearAvailable'),
      icon: 'fourthGear',
      observed: observedDate('fourthGear'),
    });
  }
  return items;
});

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
      <li v-for="update in updates" :key="update.icon">
        <span
          class="scan-availability-icon"
          :role="compact ? 'img' : undefined"
          :aria-label="compact ? update.label : undefined"
          :aria-hidden="compact ? undefined : true"
          :title="compact ? [update.label, update.observed].filter(Boolean).join('\n') : undefined"
        >
          <svg aria-hidden="true" viewBox="0 0 16 16">
            <path
              v-if="update.icon === 'mystic'"
              fill="currentColor"
              d="M8 2c.7 3.6 2.4 5.3 6 6-3.6.7-5.3 2.4-6 6-.7-3.6-2.4-5.3-6-6 3.6-.7 5.3-2.4 6-6Z"
            />
            <path
              v-else
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M10 13V3L4 9.5h8"
            />
          </svg>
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
</style>
