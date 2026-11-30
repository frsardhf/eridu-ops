<script setup lang="ts">
import { computed, toRef } from 'vue';
import {
  useStudentGearDisplay,
  getEquipmentTypeName,
  getEquipmentStatusLabel,
} from '@/composables/useStudentGearDisplay';
import { $t } from '@/locales';
import { getEquipmentSlotUnlockLevel } from '@/types/gear';
import {
  resolveFourthGearState,
  type StudentScanAvailabilityData,
} from '@/lib/utils/studentAvailabilityUtils';
import type { EquipmentLevels, GradeLevels, ExclusiveGearLevel } from '@/types/gear';
import { StudentProps } from '@/types/student';

const props = defineProps<{
  student: StudentProps;
  gradeLevels: GradeLevels;
  equipmentLevels: EquipmentLevels;
  exclusiveGearLevel: ExclusiveGearLevel;
  hasExclusiveGear: boolean;
  currentLevel: number;
  maxUnlockableGearTier: number;
  isExclusiveGearUpcoming: boolean;
  scanAvailability?: StudentScanAvailabilityData;
}>();

const {
  getEquipmentIconUrl,
  getEquipmentDisplay,
  getExclusiveGearIconUrl,
  getExclusiveGearDisplay,
} = useStudentGearDisplay(
  toRef(() => props.student),
  toRef(() => props.gradeLevels),
  toRef(() => props.equipmentLevels),
  toRef(() => props.exclusiveGearLevel),
);
const exclusiveGear = computed(getExclusiveGearDisplay);
const fourthGearState = computed(() =>
  resolveFourthGearState(props.scanAvailability?.fourthGear, exclusiveGear.value.current),
);
const equippedWithoutTier = computed(
  () => fourthGearState.value === 'equipped' && exclusiveGear.value.current === 0,
);
const slots = computed(() =>
  (props.student.Equipment ?? []).map((type, index) => {
    const { current, target } = getEquipmentDisplay(type);
    const unlockLevel = getEquipmentSlotUnlockLevel(index);
    return {
      type,
      current,
      target,
      label: getEquipmentStatusLabel(current, props.currentLevel, unlockLevel),
      locked: current === 0 && props.currentLevel < unlockLevel,
      unlockLevel,
    };
  }),
);
</script>

<template>
  <div class="modal-section-card">
    <div class="equipment-row">
      <div
        v-for="slot in slots"
        :key="slot.type"
        class="equipment-card"
        :class="{ 'placeholder-card': slot.current === 0 }"
      >
        <div class="modal-item-icon" :class="{ 'placeholder-icon': slot.current === 0 }">
          <div class="equipment-type-badge">{{ getEquipmentTypeName(slot.type) }}</div>
          <img
            v-if="slot.current > 0"
            :src="getEquipmentIconUrl(slot.type, slot.current)"
            :alt="slot.label"
            class="equipment-image"
            loading="lazy"
          />
          <svg
            v-else-if="slot.locked"
            class="lock-icon-small"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 448 512"
            aria-hidden="true"
          >
            <path
              fill="currentColor"
              d="M144 144v48H304V144c0-44.2-35.8-80-80-80s-80 35.8-80 80zM80 192V144C80 64.5 144.5 0 224 0s144 64.5 144 144v48h16c35.3 0 64 28.7 64 64V448c0 35.3-28.7 64-64 64H64c-35.3 0-64-28.7-64-64V256c0-35.3 28.7-64 64-64H80z"
            />
          </svg>
          <div
            class="tier-indicator"
            :title="
              slot.locked ? $t('equipmentUnlockLevel', { level: slot.unlockLevel }) : undefined
            "
          >
            {{ slot.label }}
            <span v-if="slot.target > slot.current" class="tier-target">
              → {{ $t('tier') }}{{ slot.target }}
            </span>
          </div>
        </div>
      </div>

      <div class="equipment-card" :class="{ 'placeholder-card': !hasExclusiveGear }">
        <div class="modal-item-icon" :class="{ 'placeholder-icon': !hasExclusiveGear }">
          <div class="equipment-type-badge" :class="{ 'placeholder-badge': !hasExclusiveGear }">
            {{ $t('exclusiveGear') }}
          </div>

          <template v-if="hasExclusiveGear">
            <img
              :src="getExclusiveGearIconUrl()"
              :alt="student?.Gear?.Name || $t('exclusiveGear')"
              class="equipment-image exclusive-gear-image"
              loading="lazy"
            />
          </template>

          <template v-else>
            <svg class="lock-icon-small" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 448 512">
              <path
                fill="currentColor"
                d="M144 144v48H304V144c0-44.2-35.8-80-80-80s-80 35.8-80 80zM80 192V144C80 64.5 144.5 0 224 0s144 64.5 144 144v48h16c35.3 0 64 28.7 64 64V448c0 35.3-28.7 64-64 64H64c-35.3 0-64-28.7-64-64V256c0-35.3 28.7-64 64-64H80z"
              />
            </svg>
          </template>

          <div
            class="tier-indicator"
            :class="{ 'placeholder-tier': !hasExclusiveGear }"
            :title="
              isExclusiveGearUpcoming
                ? $t('server.upcoming')
                : equippedWithoutTier
                  ? $t('studentScan.unread')
                  : undefined
            "
          >
            <template v-if="!hasExclusiveGear">
              {{ $t('empty') }}
            </template>
            <template v-else>
              {{
                exclusiveGear.current > 0
                  ? `${$t('tier')}${exclusiveGear.current}`
                  : equippedWithoutTier
                    ? $t('studentScan.gearStates.equipped')
                    : $t(
                        maxUnlockableGearTier > 0 || fourthGearState === 'available'
                          ? 'empty'
                          : 'locked',
                      )
              }}
              <span class="tier-target" v-if="!exclusiveGear.isSame">
                → {{ $t('tier') }}{{ exclusiveGear.target }}
              </span>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.equipment-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 0.5rem;
}

.equipment-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  border-radius: 8px;
  background: var(--background-primary);
  position: relative;
}

/* Extra margin not in shared .modal-item-icon */
.modal-item-icon {
  margin: 0.5rem 0;
}

.equipment-type-badge {
  position: absolute;
  top: -10px;
  left: 50%;
  transform: translateX(-50%);
  background-color: var(--accent-color);
  color: white;
  padding: 0.2rem 0.5rem;
  width: max-content;
  border-radius: 10px;
  font-size: 0.7rem;
  font-weight: 700;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
  z-index: 2;
}

.exclusive-gear-image {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.tier-indicator {
  position: absolute;
  bottom: -10px;
  left: 50%;
  transform: translateX(-50%);
  background-color: var(--background-primary);
  color: var(--text-primary);
  padding: 0.2rem 0.5rem;
  border-radius: 10px;
  font-size: 0.8rem;
  font-weight: 600;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
  white-space: nowrap;
}

.tier-target {
  color: var(--accent-color);
  font-weight: 700;
}

.placeholder-card {
  border: 2px dashed var(--border-color);
  background: transparent;
  opacity: 0.6;
}

.placeholder-icon {
  background: transparent;
}

.placeholder-badge {
  background-color: var(--text-secondary);
}

.lock-icon-small {
  width: 28px;
  height: 28px;
  color: var(--text-secondary);
  opacity: 0.5;
}

.placeholder-tier {
  color: var(--text-secondary);
  font-style: italic;
  font-weight: 500;
}

@media (max-width: 768px) {
  .equipment-type-badge,
  .tier-indicator {
    font-size: 0.65rem;
    padding: 0.15rem 0.4rem;
  }
}

@media (max-width: 480px) {
  .equipment-row {
    grid-template-columns: repeat(2, 1fr);
  }
}
</style>
