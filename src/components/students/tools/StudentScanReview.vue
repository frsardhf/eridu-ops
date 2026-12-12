<script setup lang="ts">
import { computed } from 'vue';
import StarIcon from '@/components/shared/StarIcon.vue';
import { getEquipmentTypeName } from '@/composables/useStudentGearDisplay';
import { WEAPON_STAR_THRESHOLD } from '@/lib/constants/gameConstants';
import { getBulletTypeColor } from '@/lib/utils/colorUtils';
import type {
  StudentScanReview,
  StudentScanReviewField,
} from '@/lib/services/studentScanImportService';
import {
  getBondIconUrl,
  getEquipmentIconUrl,
  getExclusiveGearIconUrl,
  getSkillIconUrl,
  getWeaponIconUrl,
} from '@/lib/utils/iconUtils';
import { $t } from '@/locales';
import { getEquipmentSlotUnlockLevel } from '@/types/gear';
import type { SkillType } from '@/types/upgrade';

const props = defineProps<{ review: StudentScanReview; compact?: boolean }>();
const skillColor = computed(() => getBulletTypeColor(props.review.bulletType));

const skillFields: Partial<Record<string, SkillType>> = {
  ex: 'Ex',
  basic: 'Public',
  passive: 'Passive',
  sub: 'ExtraPassive',
};
const gearFields = ['gear1', 'gear2', 'gear3'];

function formatValue(field: string, value: StudentScanReviewField['scanned']): string {
  if (value === null) return $t('studentScan.noValue');
  if (field === 'isOwned') return $t(value ? 'ownership.recruited' : 'ownership.notRecruited');
  if (field === 'weapon_upgrade' && typeof value === 'number') {
    return value === 1
      ? $t('studentScan.equipWeaponReady')
      : $t('studentScan.weaponBreakthroughReady', { from: value - 1, to: value });
  }
  if (typeof value === 'boolean') return $t(value ? 'studentScan.yes' : 'studentScan.no');
  if (field === 'gear4_state') return $t(`studentScan.gearStates.${value}`);
  if (typeof value !== 'number') return String(value);
  if (field === 'grade') {
    return value <= WEAPON_STAR_THRESHOLD
      ? `${value}★`
      : `${WEAPON_STAR_THRESHOLD}★ / UE${value - WEAPON_STAR_THRESHOLD}`;
  }
  if (gearFields.includes(field) || field === 'gear_bond') {
    return value > 0 ? `${$t('tier')}${value}` : $t('studentScan.gearStates.empty');
  }
  if (field === 'ue_level' && value === 0) return $t('studentScan.gearStates.empty');
  return `Lv. ${value}`;
}

function describeCurrent(
  field: string,
  value: StudentScanReviewField['scanned'],
  lock: number | null,
) {
  return lock === null
    ? { text: formatValue(field, value), lockLabel: '' }
    : { text: `Lv. ${lock}`, lockLabel: $t('studentScan.lockedUntil', { level: lock }) };
}

function describeTarget({ field, target, targetAfter }: StudentScanReviewField) {
  const currentText = target === null ? '—' : formatValue(field, target);
  if (targetAfter === null || targetAfter === target) {
    return { text: currentText, afterLabel: '' };
  }
  const afterText = formatValue(field, targetAfter);
  const repeatedPrefix = ['Lv. ', `${WEAPON_STAR_THRESHOLD}★ / `].find(
    (prefix) => currentText.startsWith(prefix) && afterText.startsWith(prefix),
  );
  return {
    text: `${currentText} → ${afterText.slice(repeatedPrefix?.length ?? 0)}`,
    afterLabel: `${$t('studentScan.targetAfter')} ${afterText}`,
  };
}

const tiles = computed(() =>
  props.review.fields.map((entry) => {
    const { field, saved, scanned, status } = entry;
    const gearSlot = gearFields.indexOf(field);
    const gearType = props.review.equipment[gearSlot];
    const skill = skillFields[field];
    const skillIcon = skill && props.review.skillIcons[skill];
    const unlockLevel = getEquipmentSlotUnlockLevel(gearSlot);
    const savedLock =
      gearType &&
      saved === 0 &&
      props.review.savedLevel !== null &&
      props.review.savedLevel < unlockLevel
        ? unlockLevel
        : null;
    const scannedLock =
      gearType &&
      scanned === 0 &&
      props.review.scannedLevel !== null &&
      props.review.scannedLevel < unlockLevel
        ? unlockLevel
        : null;
    const iconValue = typeof scanned === 'number' && scanned > 0 ? scanned : saved;
    let icon = '';
    if (skillIcon) icon = getSkillIconUrl(skillIcon);
    else if (gearType && typeof iconValue === 'number' && iconValue > 0)
      icon = getEquipmentIconUrl(gearType, iconValue);
    else if (field === 'gear_bond') icon = getExclusiveGearIconUrl(props.review.exclusiveGearId);
    else if (field === 'ue_level' || field === 'weapon_upgrade')
      icon = getWeaponIconUrl(props.review.weaponImage);
    else if (field === 'bond') icon = getBondIconUrl();

    const decreased = typeof saved === 'number' && typeof scanned === 'number' && scanned < saved;

    return {
      field,
      icon,
      isSkill: !!skillIcon,
      label: gearType
        ? getEquipmentTypeName(gearType)
        : $t(field === 'isOwned' ? 'planHistory.fields.ownership' : `studentScan.fields.${field}`),
      currentValues: [
        {
          columnClass: 'scan-saved',
          label: $t('studentScan.savedCurrent'),
          ...describeCurrent(field, saved, savedLock),
          decreased: false,
          needsReview: false,
        },
        {
          columnClass: 'scan-observed',
          label: $t('studentScan.scannedCurrent'),
          ...(status
            ? { text: $t(`studentScan.${status}`), lockLabel: '' }
            : describeCurrent(field, scanned, scannedLock)),
          decreased,
          needsReview: decreased || Boolean(status),
        },
      ],
      target: describeTarget(entry),
      hasTarget: entry.target !== null || entry.targetAfter !== null,
    };
  }),
);
</script>

<template>
  <div class="scan-fields" :class="{ 'scan-fields--compact': compact }">
    <div v-for="tile in tiles" :key="tile.field" class="scan-field" :data-field="tile.field">
      <div class="scan-field-heading">
        <img
          v-if="tile.icon"
          :src="tile.icon"
          alt=""
          class="scan-field-icon"
          :class="{ 'scan-field-icon--skill': tile.isSkill }"
          loading="lazy"
        />
        <StarIcon v-else-if="tile.field === 'grade'" class="scan-field-star" />
        <strong>{{ tile.label }}</strong>
      </div>
      <dl class="scan-field-values">
        <div
          v-for="current in tile.currentValues"
          :key="current.columnClass"
          :class="[current.columnClass, { 'scan-observed--review': current.needsReview }]"
        >
          <dt>{{ current.label }}</dt>
          <dd>
            <template v-if="current.lockLabel">
              <span class="sr-only">{{ current.lockLabel }}</span>
              <span class="scan-locked-value" :title="current.lockLabel" aria-hidden="true">
                <svg viewBox="0 0 448 512" class="scan-field-lock">
                  <path
                    fill="currentColor"
                    d="M144 144v48H304V144c0-44.2-35.8-80-80-80s-80 35.8-80 80zM80 192V144C80 64.5 144.5 0 224 0s144 64.5 144 144v48h16c35.3 0 64 28.7 64 64V448c0 35.3-28.7 64-64 64H64c-35.3 0-64-28.7-64-64V256c0-35.3 28.7-64 64-64h16z"
                  />
                </svg>
                {{ current.text }}
              </span>
            </template>
            <template v-else>
              <span v-if="current.decreased" aria-hidden="true">↓ </span>{{ current.text }}
            </template>
          </dd>
        </div>
        <div v-if="!compact || tile.hasTarget" class="scan-target">
          <dt>{{ $t('studentScan.plannerTarget') }}</dt>
          <dd
            :class="{ 'scan-target-after': tile.target.afterLabel }"
            :title="tile.target.afterLabel || undefined"
          >
            {{ tile.target.text }}
          </dd>
        </div>
      </dl>
    </div>
  </div>
</template>

<style scoped>
.scan-fields {
  display: grid;
  grid-template-columns: repeat(
    auto-fit,
    minmax(min(100%, var(--scan-detail-tile-width, 300px)), 1fr)
  );
  gap: 8px;
  margin-top: 8px;
}
.scan-field {
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--border-color);
  border-radius: 9px;
  background: var(--background-primary);
}
.scan-field-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  padding: 0 4px 6px;
  font-size: 0.88rem;
}
.scan-field-icon {
  width: 42px;
  height: 32px;
  object-fit: contain;
}
.scan-field-icon--skill {
  width: 32px;
  padding: 3px;
  background: v-bind(skillColor);
  clip-path: polygon(50% 0, 96% 24%, 96% 76%, 50% 100%, 4% 76%, 4% 24%);
}
.scan-field-star {
  width: 24px;
  height: 24px;
  margin: 0 5px;
  color: var(--color-grade-gold);
}
.scan-locked-value {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.scan-field-lock {
  width: 10px;
  height: 12px;
  flex: none;
  color: var(--text-secondary);
}
.scan-field-values {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin: 0;
}
.scan-field-values > div {
  display: grid;
  grid-template-rows: subgrid;
  grid-row: span 2;
  gap: 3px;
  padding: 6px;
  border-radius: 5px;
  background: var(--background-secondary);
  overflow-wrap: anywhere;
}
.scan-field-values dt {
  color: var(--text-secondary);
  font-size: 0.72rem;
}
.scan-field-values dd {
  margin: 0;
  font-size: 0.83rem;
  line-height: 1.35;
}
.scan-field-values .scan-observed {
  background: color-mix(in srgb, var(--accent-color) 12%, var(--background-primary));
  font-weight: 650;
}
.scan-field-values .scan-observed--review {
  background: color-mix(in srgb, var(--color-warning) 20%, var(--background-primary));
}
.scan-target-after {
  font-weight: 700;
}

.scan-fields--compact {
  container-type: inline-size;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 192px), 1fr));
  gap: 6px;
}
.scan-fields--compact .scan-field {
  display: grid;
  grid-template-rows: auto 1fr;
  gap: 4px;
  padding: 6px 8px;
}
.scan-fields--compact .scan-field-heading {
  gap: 5px;
  min-height: 24px;
  padding: 0;
  font-size: 0.81rem;
  overflow-wrap: anywhere;
}
.scan-fields--compact .scan-field-icon {
  flex: none;
  width: 24px;
  height: 21px;
}
.scan-fields--compact .scan-field-icon--skill {
  width: 21px;
  padding: 2px;
}
.scan-fields--compact .scan-field-star {
  width: 16px;
  height: 16px;
  margin: 0;
}
.scan-fields--compact .scan-field-values:not(:has(.scan-target)) {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.scan-fields--compact .scan-field-values > div {
  padding: 3px 4px;
}
.scan-fields--compact .scan-field-values {
  align-content: start;
}
.scan-fields--compact .scan-field-values dd {
  text-wrap: balance;
}
.scan-fields--compact .scan-saved,
.scan-fields--compact .scan-target {
  background: transparent;
}
.scan-fields--compact .scan-target {
  border-inline-start: 1px solid var(--border-color);
  border-radius: 0 5px 5px 0;
}
@container (min-width: 340px) {
  .scan-fields--compact > .scan-field:only-child {
    grid-template-columns: minmax(0, 1fr) minmax(0, 3fr);
    grid-template-rows: auto;
    align-items: center;
    gap: 6px;
  }
}
</style>
