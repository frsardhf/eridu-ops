<script setup lang="ts">
import { computed, toRef } from 'vue';
import {
  useStudentGearDisplay,
  getEquipmentTypeName,
  getEquipmentStatusLabel,
} from '@/composables/useStudentGearDisplay';
import { getMaxTierForTypeSync } from '@/lib/utils/gearMaterialUtils';
import { clampLevelPair } from '@/lib/utils/upgradeUtils';
import { MAX_EXCLUSIVE_GEAR_LEVEL } from '@/lib/constants/gameConstants';
import { $t } from '@/locales';
import { getEquipmentSlotUnlockLevel } from '@/types/gear';
import type { EquipmentType, EquipmentLevels, ExclusiveGearLevel } from '@/types/gear';
import { StudentProps } from '@/types/student';
import NumberStepper from '@/components/students/modal/shared/NumberStepper.vue';

const props = defineProps<{
  student: StudentProps;
  equipmentLevels: EquipmentLevels;
  exclusiveGearLevel: ExclusiveGearLevel;
  hasExclusiveGear: boolean;
  currentLevel: number;
  maxUnlockableGearTier: number;
  isExclusiveGearUpcoming: boolean;
  allGearsMaxed: boolean;
  targetGearsMaxed: boolean;
}>();

const emit = defineEmits<{
  (e: 'update-equipment', type: EquipmentType, current: number, target: number): void;
  (e: 'update-exclusive-gear', current: number, target: number): void;
  (e: 'toggle-max-gears', checked: boolean): void;
  (e: 'toggle-max-target-gears', checked: boolean): void;
}>();

const {
  getEquipmentIconUrl,
  getEquipmentDisplay,
  getExclusiveGearIconUrl,
  getExclusiveGearDisplay,
} = useStudentGearDisplay(
  toRef(() => props.student),
  () => ({}),
  toRef(() => props.equipmentLevels),
  toRef(() => props.exclusiveGearLevel),
);

const equipmentStates = computed(() =>
  (props.student.Equipment ?? []).map((type, index) => {
    const display = getEquipmentDisplay(type);
    const unlockLevel = getEquipmentSlotUnlockLevel(index);
    const max = getMaxTierForTypeSync(type);
    return {
      type,
      ...display,
      max,
      maxCurrent: props.currentLevel < unlockLevel ? 0 : max,
      unlockLevel,
      label: getEquipmentStatusLabel(display.current, props.currentLevel, unlockLevel),
    };
  }),
);

const exclusiveGearState = computed(() => {
  const d = getExclusiveGearDisplay();
  return {
    current: d.current,
    target: d.target,
    maxCurrent: props.maxUnlockableGearTier,
  };
});

function updateEquipmentCurrent(type: EquipmentType, value: number) {
  const state = equipmentStates.value.find((slot) => slot.type === type);
  if (!state || !Number.isInteger(value)) return;
  const result = clampLevelPair(value, state.target, 0, state.maxCurrent, false);
  if (result) emit('update-equipment', type, result.current, result.target);
}

function updateEquipmentTarget(type: EquipmentType, value: number) {
  const state = equipmentStates.value.find((slot) => slot.type === type);
  if (!state || !Number.isInteger(value)) return;
  const result = clampLevelPair(value, state.current, state.current, state.max, true);
  if (result) emit('update-equipment', type, result.current, result.target);
}

function updateExclusiveGearCurrent(value: number) {
  const target = getExclusiveGearDisplay().target;
  const result = clampLevelPair(value, target, 0, props.maxUnlockableGearTier, false);
  if (result) emit('update-exclusive-gear', result.current, result.target);
}

function updateExclusiveGearTarget(value: number) {
  if (!Number.isInteger(value)) return;
  const current = getExclusiveGearDisplay().current;
  const result = clampLevelPair(value, current, current, MAX_EXCLUSIVE_GEAR_LEVEL, true);
  if (result) emit('update-exclusive-gear', result.current, result.target);
}
</script>

<template>
  <div class="modal-section-card">
    <h3 class="sr-only">{{ $t('gears') }}</h3>

    <div class="modal-options-rail">
      <div class="modal-toggle-item">
        <input
          type="checkbox"
          id="max-all-gears"
          name="max-all-gears"
          :checked="props.allGearsMaxed"
          @change="(e) => emit('toggle-max-gears', (e.target as HTMLInputElement).checked)"
        />
        <label for="max-all-gears">{{ $t('maxAll') }}</label>
      </div>
      <div class="modal-toggle-item">
        <input
          type="checkbox"
          id="max-target-gears"
          name="max-target-gears"
          :checked="props.targetGearsMaxed"
          :disabled="props.allGearsMaxed"
          @change="(e) => emit('toggle-max-target-gears', (e.target as HTMLInputElement).checked)"
        />
        <label for="max-target-gears">{{ $t('maxTarget') }}</label>
      </div>
    </div>

    <div class="equipment-grid">
      <!-- Regular Equipment Items -->
      <div
        v-for="state in equipmentStates"
        :key="state.type"
        class="modal-grid-item equipment-item"
      >
        <div class="level-control">
          <NumberStepper
            :value="state.current"
            :min="0"
            :max="state.maxCurrent"
            :disabled="state.maxCurrent === 0 && state.current === 0"
            :name="`${state.type.toLowerCase()}-current`"
            :aria-label="`${$t('currentEquipment')} ${getEquipmentTypeName(state.type)}`"
            @change="updateEquipmentCurrent(state.type, $event)"
          />
        </div>

        <div class="modal-item-icon">
          <img
            v-if="state.current > 0"
            :src="getEquipmentIconUrl(state.type, state.current)"
            :alt="`${getEquipmentTypeName(state.type)} ${state.label}`"
            class="equipment-image"
            loading="lazy"
          />
          <span v-else class="empty-slot-label">
            {{
              state.maxCurrent === 0
                ? $t('equipmentUnlockLevel', { level: state.unlockLevel })
                : state.label
            }}
          </span>
        </div>

        <div class="level-control">
          <NumberStepper
            :value="state.target"
            :min="state.current"
            :max="state.max"
            variant="target"
            :name="`${state.type.toLowerCase()}-target`"
            :aria-label="`${$t('targetEquipment')} ${getEquipmentTypeName(state.type)}`"
            @change="updateEquipmentTarget(state.type, $event)"
          />
        </div>
      </div>

      <!-- Exclusive Gear -->
      <div
        class="modal-grid-item equipment-item"
        :class="{ 'placeholder-item': !hasExclusiveGear }"
      >
        <!-- Current Level Control -->
        <div class="level-control" :class="{ 'placeholder-control': !hasExclusiveGear }">
          <NumberStepper
            :value="exclusiveGearState.current"
            :min="0"
            :max="exclusiveGearState.maxCurrent"
            name="exclusive-gear-current"
            :disabled="!hasExclusiveGear || exclusiveGearState.maxCurrent === 0"
            @change="updateExclusiveGearCurrent($event)"
          />
        </div>

        <!-- Gear Icon -->
        <div class="modal-item-icon" :class="{ 'placeholder-icon': !hasExclusiveGear }">
          <!-- Show gear image if student has gear -->
          <template v-if="hasExclusiveGear">
            <img
              :src="getExclusiveGearIconUrl()"
              :alt="student?.Gear?.Name || $t('exclusiveGear')"
              class="equipment-image"
              loading="lazy"
            />
            <!-- Lock overlay when bond too low -->
            <div v-if="maxUnlockableGearTier === 0" class="gear-lock-overlay">
              <svg
                class="lock-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              <span class="lock-text">
                {{ $t(isExclusiveGearUpcoming ? 'server.upcoming' : 'bondRequired') }}
              </span>
            </div>
          </template>

          <!-- Empty placeholder if no gear data -->
          <template v-else>
            <svg
              class="lock-icon-placeholder"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </template>
        </div>

        <!-- Target Level Control -->
        <div class="level-control" :class="{ 'placeholder-control': !hasExclusiveGear }">
          <NumberStepper
            :value="exclusiveGearState.target"
            :min="exclusiveGearState.current"
            :max="MAX_EXCLUSIVE_GEAR_LEVEL"
            variant="target"
            name="exclusive-gear-target"
            :disabled="!hasExclusiveGear"
            @change="updateExclusiveGearTarget($event)"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.equipment-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 0.5rem;
}

.equipment-item {
  position: relative;
}

.empty-slot-label {
  color: var(--text-secondary);
  font-size: 0.75rem;
  text-align: center;
}

/* Exclusive Gear Placeholder Styles */
.placeholder-item {
  border: 2px dashed var(--border-color);
  opacity: 0.6;
}

.placeholder-icon {
  background: transparent !important;
}

.lock-icon-placeholder {
  width: 32px;
  height: 32px;
  color: var(--text-secondary);
  opacity: 0.5;
}

.placeholder-control {
  opacity: 0.5;
}

.custom-number-input.disabled {
  pointer-events: none;
  opacity: 0.5;
}

.level-input.disabled {
  cursor: not-allowed;
}

/* Gear Lock Overlay (when bond too low) */
.gear-lock-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.6);
  border-radius: 10px;
  z-index: 3;
}

.lock-icon {
  width: 24px;
  height: 24px;
  color: white;
  opacity: 0.8;
}

.lock-text {
  font-size: 0.7rem;
  color: white;
  margin-top: 4px;
  text-align: center;
}
</style>
