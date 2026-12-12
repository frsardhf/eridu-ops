<script setup lang="ts">
import { computed, toRef } from 'vue';
import { useStudentGearDisplay } from '@/composables/useStudentGearDisplay';
import { makeCurrentTargetPair } from '@/lib/utils/upgradeUtils';
import {
  MAX_GRADE,
  WEAPON_STAR_THRESHOLD as TRESHOLD,
  getExclusiveWeaponMaxLevel,
} from '@/lib/constants/gameConstants';
import { $t } from '@/locales';
import { StudentProps } from '@/types/student';
import type { GradeLevels } from '@/types/gear';
import StarRatingGroup from '@/components/students/modal/shared/StarRatingGroup.vue';

const props = defineProps<{
  student: StudentProps;
  gradeLevels: GradeLevels;
  exclusiveWeaponLevel?: number;
}>();

const emit = defineEmits<{
  (e: 'update-grade', current: number, target: number): void;
  (e: 'update-weapon-level', level: number | undefined): void;
}>();

const { isMaxGrade, isWeaponLocked, currentGrade, targetGrade, getWeaponIconUrl } =
  useStudentGearDisplay(
    toRef(() => props.student),
    toRef(() => props.gradeLevels),
    () => ({}),
    () => ({}),
  );

const currentStars = computed(() => {
  const current = props.gradeLevels?.current ?? 1;
  return Array.from({ length: MAX_GRADE }, (_, i) => ({
    position: i + 1,
    isGold: i + 1 <= TRESHOLD,
    active: i + 1 <= current,
  }));
});

const targetStars = computed(() => {
  const target = props.gradeLevels?.target ?? 1;
  return Array.from({ length: MAX_GRADE }, (_, i) => ({
    position: i + 1,
    isGold: i + 1 <= TRESHOLD,
    active: i + 1 <= target,
  }));
});

const { updateCurrent: updateCurrentGrade, updateTarget: updateTargetGrade } =
  makeCurrentTargetPair(
    () => ({ current: props.gradeLevels?.current ?? 1, target: props.gradeLevels?.target ?? 1 }),
    (c, t) => emit('update-grade', c, t),
    1,
    () => MAX_GRADE,
  );

const maxWeaponLevel = computed(() => getExclusiveWeaponMaxLevel(currentGrade.value));

function updateWeaponLevel(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  if (!input.validity.valid) {
    input.value = props.exclusiveWeaponLevel?.toString() ?? '';
    return;
  }
  emit('update-weapon-level', input.value === '' ? undefined : input.valueAsNumber);
}
</script>

<template>
  <div class="grade-growth-section">
    <h3 class="sr-only">{{ $t('exclusiveWeapon') }}</h3>

    <div class="weapon-showcase">
      <div class="weapon-preview" :class="{ locked: isWeaponLocked }">
        <div class="grade-overlay">
          <div class="grade-indicators" v-if="!isMaxGrade">
            <div class="grade-pill" :class="currentGrade <= TRESHOLD ? 'gold-grade' : 'blue-grade'">
              {{ currentGrade <= TRESHOLD ? currentGrade : currentGrade - TRESHOLD }}★
            </div>
            <div class="grade-arrow">→</div>
            <div class="grade-pill" :class="targetGrade <= TRESHOLD ? 'gold-grade' : 'blue-grade'">
              {{ targetGrade <= TRESHOLD ? targetGrade : targetGrade - TRESHOLD }}★
            </div>
          </div>
          <div class="grade-max-pill" v-else>{{ $t('maxGrade') }}</div>
        </div>

        <img
          :src="getWeaponIconUrl()"
          :alt="$t('exclusiveWeapon')"
          :class="['weapon-icon', { 'icon-locked': isWeaponLocked }]"
          v-if="props.student?.WeaponImg"
        />
        <div class="weapon-icon placeholder" v-else>?</div>

        <div
          class="grade-inputs-overlay"
          :class="{ 'max-state': isMaxGrade, 'locked-state': isWeaponLocked }"
        >
          <StarRatingGroup
            class="current-group"
            :stars="currentStars"
            :min="student.StarGrade"
            :label-prefix="$t('current')"
            @select="updateCurrentGrade"
          />

          <StarRatingGroup
            v-if="!isMaxGrade"
            class="target-group"
            :stars="targetStars"
            :min="student.StarGrade"
            :label-prefix="$t('target')"
            @select="updateTargetGrade"
          />
        </div>
      </div>
    </div>

    <label v-if="!isWeaponLocked" class="weapon-level-control">
      <span>{{ $t('exclusiveWeaponLevel') }}</span>
      <input
        :value="exclusiveWeaponLevel ?? ''"
        :placeholder="$t('unknown')"
        type="number"
        name="exclusive-weapon-level"
        min="1"
        :max="maxWeaponLevel"
        @change="updateWeaponLevel"
        @keydown.enter.prevent="($event.currentTarget as HTMLInputElement).blur()"
      />
    </label>
  </div>
</template>

<style scoped>
.grade-growth-section {
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--border-color);
  background: var(--card-background);
  width: 100%;
}

.grade-indicators {
  display: flex;
  align-items: center;
  gap: 6px;
}

.grade-pill {
  padding: 4px 8px;
  border-radius: 10px;
  font-size: 0.8em;
  font-weight: bold;
}

.grade-pill.gold-grade {
  background: color-mix(in srgb, var(--color-grade-gold) 20%, transparent);
  color: var(--color-grade-gold);
}

.grade-pill.blue-grade {
  background: color-mix(in srgb, var(--color-grade-blue) 20%, transparent);
  color: var(--color-grade-blue);
}

.grade-arrow {
  color: var(--text-secondary);
  font-size: 0.85rem;
  font-weight: 600;
}

.grade-max-pill {
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--color-grade-gold) 32%, transparent),
    color-mix(in srgb, var(--color-grade-blue) 28%, transparent)
  );
  padding: 4px 12px;
  border-radius: 10px;
  font-size: 0.8em;
  font-weight: bold;
  letter-spacing: 1px;
}

.weapon-showcase {
  position: relative;
  align-items: center;
  background: var(--background-primary);
  min-height: 170px;
  overflow: hidden;
}

.weapon-preview {
  width: 100%;
  min-height: 170px;
  display: flex;
  background: var(--card-background);
  align-items: center;
  justify-content: center;
  position: relative;
}

.grade-overlay {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 999px;
  backdrop-filter: blur(4px);
}

.grade-inputs-overlay {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  z-index: 2;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.grade-inputs-overlay.max-state {
  justify-content: flex-end;
}

.grade-inputs-overlay.max-state .current-group {
  margin-right: 0;
}

.current-group {
  margin-right: auto;
}

.weapon-icon {
  width: auto;
  max-width: 100%;
  object-fit: contain;
  object-position: center;
}

.weapon-icon.placeholder {
  background: rgba(0, 0, 0, 0.3);
  width: 100%;
  height: 140px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  font-size: 1.5em;
  border-radius: 8px;
}

.weapon-level-control {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-top: 1px solid var(--border-color);
  color: var(--text-secondary);
  font-size: 0.85rem;
  font-weight: 600;
}

.weapon-level-control input {
  width: 6.5rem;
  min-width: 0;
  min-height: 30px;
  padding: 4px 6px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--input-color, var(--background-primary));
  color: var(--text-primary);
  font: inherit;
  text-align: center;
}

.weapon-level-control input:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 1px;
}

@media (max-width: 520px) {
  .grade-inputs-overlay.max-state {
    justify-content: flex-end;
  }

  .grade-inputs-overlay.max-state .grade-stars-group {
    flex: 0 1 auto;
    width: auto;
  }
}
</style>
