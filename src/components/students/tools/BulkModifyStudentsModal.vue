<script setup lang="ts">
import { computed, onMounted, ref, type Ref, watch } from 'vue';
import {
  useBulkStudentModify,
  getBulkFilterData,
  type BulkFormPatch,
} from '@/lib/hooks/useBulkStudentModify';
import type { FormRecord } from '@/lib/hooks/useBulkStudentModify';
import { $t } from '@/locales';
import { AVAILABILITY_OPTIONS } from '@/composables/useFilterLabels';
import { getStudentAvailability } from '@/lib/utils/studentAvailabilityUtils';
import { StudentProps } from '@/types/student';
import { getStudentIconUrl } from '@/lib/utils/iconUtils';
import { studentMatchesQuery } from '@/lib/utils/sortUtils';
import { isQuotaExceededError, clearImageCacheStorage } from '@/lib/utils/storageQuota';
import StarIcon from '@/components/shared/StarIcon.vue';
import LoadingSpinner from '@/components/shared/LoadingSpinner.vue';
import {
  getExclusiveWeaponMaxLevel,
  MAX_LEVEL,
  MAX_BOND_LEVEL,
  MIN_BOND_LEVEL,
  MAX_GRADE,
  WEAPON_STAR_THRESHOLD,
  MAX_EX_SKILL_LEVEL,
  MAX_SKILL_LEVEL,
  MAX_POTENTIAL_LEVEL,
} from '@/lib/constants/gameConstants';
import { useAnalytics } from '@/lib/hooks/useAnalytics';

type OwnershipFilter = 'all' | 'owned' | 'unowned';

const BULK_CONFIRM_THRESHOLD = 100;
const MAX_WEAPON_LEVEL = getExclusiveWeaponMaxLevel(MAX_GRADE);

const props = defineProps<{
  students: StudentProps[];
}>();

const emit = defineEmits<{
  close: [];
}>();

type BulkFieldValues = {
  bond: string;
  characterLevel: string;
  characterLevelTarget: string;
  skillEx: string;
  skillExTarget: string;
  skillPublic: string;
  skillPublicTarget: string;
  skillPassive: string;
  skillPassiveTarget: string;
  skillExtraPassive: string;
  skillExtraPassiveTarget: string;
  equipmentTierSlot1: string;
  equipmentTargetSlot1: string;
  equipmentTierSlot2: string;
  equipmentTargetSlot2: string;
  equipmentTierSlot3: string;
  equipmentTargetSlot3: string;
  gradeLevel: string;
  exclusiveWeaponLevel: string;
  potentialLevel: string;
};

// --- Setup ---
const { bulkSetOwnership: applyOwnershipBulk, submitBulkPatch } = useBulkStudentModify();
const { track } = useAnalytics();

const isSubmitting = ref(false);
const selectedStudentIds = ref<number[]>([]);
const selectedStarFilters = ref<number[]>([]);
const selectedAvailabilityFilters = ref<number[]>([]);
const selectAllInput = ref<HTMLInputElement | null>(null);
const nonDefaultPersistedIds = ref<Set<number>>(new Set());
const allFormData = ref<Record<number, FormRecord>>({});
const isFormDataLoaded = ref(false);
const enableTargets = ref(false);
const searchQuery = ref('');
const characterLevelFilter = ref('');
const debouncedCharLevelFilter = ref('');
const showUnfilledOnly = ref(false);
// Default: show owned students only; user can change to 'all' or 'unowned'
const ownershipFilter = ref<OwnershipFilter>('owned');

const fieldValues = ref<BulkFieldValues>({
  bond: '',
  characterLevel: '',
  characterLevelTarget: '',
  skillEx: '',
  skillExTarget: '',
  skillPublic: '',
  skillPublicTarget: '',
  skillPassive: '',
  skillPassiveTarget: '',
  skillExtraPassive: '',
  skillExtraPassiveTarget: '',
  equipmentTierSlot1: '',
  equipmentTargetSlot1: '',
  equipmentTierSlot2: '',
  equipmentTargetSlot2: '',
  equipmentTierSlot3: '',
  equipmentTargetSlot3: '',
  gradeLevel: '',
  exclusiveWeaponLevel: '',
  potentialLevel: '',
});

// --- Computed ---
const selectedIdSet = computed(() => new Set(selectedStudentIds.value));

const filteredStudents = computed<StudentProps[]>(() => {
  const charLevelRaw = String(debouncedCharLevelFilter.value ?? '');
  const parsedCharLevel = charLevelRaw ? Number(charLevelRaw) : null;
  const hasCharFilter =
    parsedCharLevel !== null && Number.isFinite(parsedCharLevel) && parsedCharLevel > 0;

  const query = searchQuery.value.trim();

  return props.students.filter((student) => {
    if (query && !studentMatchesQuery(student, query)) return false;

    const availability = getStudentAvailability(student);
    const matchStar =
      selectedStarFilters.value.length === 0 ||
      selectedStarFilters.value.includes(student.StarGrade);
    const matchAvailability =
      selectedAvailabilityFilters.value.length === 0 ||
      selectedAvailabilityFilters.value.includes(availability);

    if (!matchStar || !matchAvailability) return false;

    if (isFormDataLoaded.value) {
      // Ownership filter
      if (ownershipFilter.value !== 'all') {
        const isOwned = allFormData.value[student.Id]?.isOwned !== false;
        if (ownershipFilter.value === 'owned' && !isOwned) return false;
        if (ownershipFilter.value === 'unowned' && isOwned) return false;
      }

      if (showUnfilledOnly.value) {
        if (nonDefaultPersistedIds.value.has(student.Id)) return false;
      }

      if (hasCharFilter) {
        const form = allFormData.value[student.Id];
        if (!form || !form.characterLevels) return false;
        if (form.characterLevels.current !== parsedCharLevel) return false;
      }
    }

    return true;
  });
});

const filteredStudentIds = computed(() => filteredStudents.value.map((student) => student.Id));

const selectedCount = computed(() => selectedStudentIds.value.length);
const totalStudentsCount = computed(() => props.students.length);

const selectedVisibleCount = computed(() => {
  return filteredStudentIds.value.filter((studentId) => selectedIdSet.value.has(studentId)).length;
});

const isAllFilteredSelected = computed(() => {
  return (
    filteredStudentIds.value.length > 0 &&
    selectedVisibleCount.value === filteredStudentIds.value.length
  );
});

const isPartiallyFilteredSelected = computed(() => {
  return selectedVisibleCount.value > 0 && !isAllFilteredSelected.value;
});

const overwriteCount = computed(() => {
  return selectedStudentIds.value.filter((studentId) => nonDefaultPersistedIds.value.has(studentId))
    .length;
});

function buildPatchFromFields(): BulkFormPatch {
  const fv = fieldValues.value;
  const targets = enableTargets.value;
  const weaponLevel = Number(fv.exclusiveWeaponLevel);

  return {
    bondLevel: parseOptionalInt(fv.bond, MIN_BOND_LEVEL, MAX_BOND_LEVEL),
    characterLevel: parseOptionalInt(fv.characterLevel, 1, MAX_LEVEL),
    characterLevelTarget: targets
      ? parseOptionalInt(fv.characterLevelTarget, 1, MAX_LEVEL)
      : undefined,
    skillEx: parseOptionalInt(fv.skillEx, 1, MAX_EX_SKILL_LEVEL),
    skillExTarget: targets ? parseOptionalInt(fv.skillExTarget, 1, MAX_EX_SKILL_LEVEL) : undefined,
    skillPublic: parseOptionalInt(fv.skillPublic, 1, MAX_SKILL_LEVEL),
    skillPublicTarget: targets
      ? parseOptionalInt(fv.skillPublicTarget, 1, MAX_SKILL_LEVEL)
      : undefined,
    skillPassive: parseOptionalInt(fv.skillPassive, 1, MAX_SKILL_LEVEL),
    skillPassiveTarget: targets
      ? parseOptionalInt(fv.skillPassiveTarget, 1, MAX_SKILL_LEVEL)
      : undefined,
    skillExtraPassive: parseOptionalInt(fv.skillExtraPassive, 1, MAX_SKILL_LEVEL),
    skillExtraPassiveTarget: targets
      ? parseOptionalInt(fv.skillExtraPassiveTarget, 1, MAX_SKILL_LEVEL)
      : undefined,
    equipmentTierSlot1: parseOptionalInt(fv.equipmentTierSlot1, 0, 10),
    equipmentTargetSlot1: targets ? parseOptionalInt(fv.equipmentTargetSlot1, 0, 10) : undefined,
    equipmentTierSlot2: parseOptionalInt(fv.equipmentTierSlot2, 0, 10),
    equipmentTargetSlot2: targets ? parseOptionalInt(fv.equipmentTargetSlot2, 0, 10) : undefined,
    equipmentTierSlot3: parseOptionalInt(fv.equipmentTierSlot3, 0, 10),
    equipmentTargetSlot3: targets ? parseOptionalInt(fv.equipmentTargetSlot3, 0, 10) : undefined,
    gradeLevel: parseOptionalInt(fv.gradeLevel, 1, MAX_GRADE),
    exclusiveWeaponLevel:
      Number.isInteger(weaponLevel) && weaponLevel >= 1 && weaponLevel <= MAX_WEAPON_LEVEL
        ? weaponLevel
        : null,
    potentialLevel: parseOptionalInt(fv.potentialLevel, 0, MAX_POTENTIAL_LEVEL),
  };
}

const formPatch = computed(buildPatchFromFields);
const gradeSkippedCount = computed(() => {
  const grade = formPatch.value.gradeLevel;
  if (grade === null) return 0;
  return props.students.filter(
    (student) => selectedIdSet.value.has(student.Id) && grade < student.StarGrade,
  ).length;
});

const weaponLevelSkippedCount = computed(() => {
  const { exclusiveWeaponLevel, gradeLevel } = formPatch.value;
  if (!isFormDataLoaded.value || exclusiveWeaponLevel === null) return 0;
  return props.students.filter((student) => {
    if (!selectedIdSet.value.has(student.Id)) return false;
    const grade =
      gradeLevel !== null && gradeLevel >= student.StarGrade
        ? gradeLevel
        : (allFormData.value[student.Id]?.gradeLevels?.current ?? student.StarGrade);
    return exclusiveWeaponLevel > getExclusiveWeaponMaxLevel(grade);
  }).length;
});

const hasAnyPatchValue = computed(() =>
  Object.entries(formPatch.value).some(
    ([field, value]) =>
      value != null &&
      (field !== 'gradeLevel' || gradeSkippedCount.value < selectedCount.value) &&
      (field !== 'exclusiveWeaponLevel' || weaponLevelSkippedCount.value < selectedCount.value),
  ),
);

const isSubmitDisabled = computed(() => {
  if (selectedCount.value === 0 || isSubmitting.value) return true;
  return !hasAnyPatchValue.value;
});

const gradeStarDisplay = computed(() => {
  const raw = fieldValues.value.gradeLevel;
  if (!raw) return null;
  const grade = Math.max(1, Math.min(MAX_GRADE, Math.floor(Number(raw))));
  if (!Number.isFinite(grade)) return null;
  return {
    starCount: grade <= WEAPON_STAR_THRESHOLD ? grade : grade - WEAPON_STAR_THRESHOLD,
    isGold: grade <= WEAPON_STAR_THRESHOLD,
  };
});

// --- Watchers & lifecycle ---
let charLevelDebounceTimer: ReturnType<typeof setTimeout> | null = null;
watch(characterLevelFilter, (val) => {
  if (charLevelDebounceTimer !== null) clearTimeout(charLevelDebounceTimer);
  charLevelDebounceTimer = setTimeout(() => {
    debouncedCharLevelFilter.value = String(val ?? '');
    charLevelDebounceTimer = null;
  }, 300);
});

watch([isAllFilteredSelected, isPartiallyFilteredSelected], () => {
  if (!selectAllInput.value) return;
  selectAllInput.value.indeterminate = isPartiallyFilteredSelected.value;
});

onMounted(async () => {
  const { nonDefaultIds, formData } = await getBulkFilterData(props.students);
  nonDefaultPersistedIds.value = nonDefaultIds;
  allFormData.value = formData;
  isFormDataLoaded.value = true;
});

// --- Helpers ---
function closeIfBackdrop(event: MouseEvent) {
  if (event.target === event.currentTarget) {
    emit('close');
  }
}

function parseOptionalInt(value: string | number, min: number, max: number): number | null {
  if (value === '') return null;

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;

  const floored = Math.floor(parsed);
  return Math.max(min, Math.min(max, floored));
}

// --- Selection ---
function toggleStudentSelection(studentId: number) {
  const selected = selectedIdSet.value;
  if (selected.has(studentId)) {
    selectedStudentIds.value = selectedStudentIds.value.filter((id) => id !== studentId);
    return;
  }
  selectedStudentIds.value = [...selectedStudentIds.value, studentId];
}

function toggleAllFilteredSelection(checked: boolean) {
  const filteredIds = filteredStudentIds.value;
  if (checked) {
    const next = new Set(selectedStudentIds.value);
    filteredIds.forEach((id) => next.add(id));
    selectedStudentIds.value = Array.from(next);
    return;
  }

  const filteredSet = new Set(filteredIds);
  selectedStudentIds.value = selectedStudentIds.value.filter((id) => !filteredSet.has(id));
}

function toggleArrayItem<T>(arr: Ref<T[]>, item: T) {
  if (arr.value.includes(item)) {
    arr.value = arr.value.filter((v) => v !== item);
    return;
  }
  arr.value = [...arr.value, item];
}

function toggleStarFilter(star: number) {
  toggleArrayItem(selectedStarFilters, star);
}

function toggleAvailabilityFilter(filter: number) {
  toggleArrayItem(selectedAvailabilityFilters, filter);
}

// --- Submit ---
async function bulkSetOwnership(owned: boolean) {
  if (selectedStudentIds.value.length === 0) return;

  const ids = selectedStudentIds.value;
  if (ids.length > BULK_CONFIRM_THRESHOLD) {
    const label = owned ? 'recruited' : 'not recruited';
    const confirmed = window.confirm(
      `You are about to mark ${ids.length} students as ${label}. Continue?`,
    );
    if (!confirmed) return;
  }

  isSubmitting.value = true;
  try {
    const updates = await applyOwnershipBulk(ids, owned, allFormData.value);
    // Reflect in local allFormData so ownership filter updates immediately
    Object.assign(allFormData.value, updates);
    track({ name: 'workflow_completed', feature: 'bulk_modify', action: 'applied' });
  } catch (error) {
    // The schaledb image cache can fill the origin's storage budget, after
    // which even tiny IndexedDB writes throw QuotaExceededError. Free that
    // cache and retry once before giving up.
    if (isQuotaExceededError(error) && (await clearImageCacheStorage())) {
      try {
        const updates = await applyOwnershipBulk(ids, owned, allFormData.value);
        Object.assign(allFormData.value, updates);
        track({ name: 'workflow_completed', feature: 'bulk_modify', action: 'applied' });
        return;
      } catch (retryError) {
        console.error('Failed to bulk-update ownership after freeing storage:', retryError);
      }
    } else {
      console.error('Failed to bulk-update ownership:', error);
    }
    if (isQuotaExceededError(error)) {
      window.alert(
        'Your browser storage is full, so the change could not be saved. ' +
          'Clearing the cached images did not free enough space. Try removing ' +
          'other site data for this browser, then reload and try again.',
      );
    }
    track({ name: 'workflow_failed', feature: 'bulk_modify', action: 'applied' });
  } finally {
    isSubmitting.value = false;
  }
}

async function submitBulkModify() {
  if (isSubmitDisabled.value) return;

  if (selectedStudentIds.value.length > BULK_CONFIRM_THRESHOLD) {
    const confirmed = window.confirm(
      `You are about to update ${selectedStudentIds.value.length} students. Continue?`,
    );
    if (!confirmed) return;
  }

  const patch = formPatch.value;

  isSubmitting.value = true;

  try {
    await submitBulkPatch(props.students, selectedStudentIds.value, patch);
    track({ name: 'workflow_completed', feature: 'bulk_modify', action: 'applied' });
    emit('close');
  } catch (error) {
    console.error('Failed to apply bulk student form update:', error);
    track({ name: 'workflow_failed', feature: 'bulk_modify', action: 'applied' });
  } finally {
    isSubmitting.value = false;
  }
}
</script>

<template>
  <div class="bulk-modal-backdrop" @click="closeIfBackdrop">
    <div class="bulk-modal">
      <div class="bulk-modal-header">
        <h2 class="bulk-modal-title">{{ $t('bulkModify.title') }}</h2>
        <button
          class="bulk-close-btn"
          type="button"
          @click="emit('close')"
          :aria-label="$t('close')"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path
              fill="currentColor"
              d="M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59 7.11 5.7a1 1 0 0 0-1.41 1.42L10.59 12 5.7 16.89a1 1 0 0 0 1.41 1.41L12 13.41l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.88a1 1 0 0 0 0-1.41Z"
            />
          </svg>
        </button>
      </div>

      <div class="bulk-modal-content">
        <section class="bulk-section">
          <div class="selection-header">
            <h3 class="section-title">{{ $t('bulkModify.studentSelection') }}</h3>
            <span class="selection-count"
              >{{ $t('bulkModify.selected') }}: {{ selectedCount }} / {{ totalStudentsCount }}</span
            >
          </div>

          <div class="filters-grid">
            <div class="filter-type">
              <span class="filter-label">{{ $t('bulkModify.filters.baseGrade') }}</span>
              <div class="filter-pills-wrap">
                <button
                  v-for="star in [1, 2, 3]"
                  :key="`star-${star}`"
                  type="button"
                  class="filter-pill"
                  :class="{ active: selectedStarFilters.includes(star) }"
                  @click="toggleStarFilter(star)"
                >
                  {{ '★'.repeat(star) }}
                </button>
              </div>
            </div>

            <div class="filter-type">
              <span class="filter-label">{{ $t('bulkModify.filters.availability') }}</span>
              <div class="filter-pills-wrap">
                <button
                  v-for="option in AVAILABILITY_OPTIONS"
                  :key="option.value"
                  type="button"
                  class="filter-pill"
                  :class="{ active: selectedAvailabilityFilters.includes(option.value) }"
                  :aria-pressed="selectedAvailabilityFilters.includes(option.value)"
                  @click="toggleAvailabilityFilter(option.value)"
                >
                  {{ $t(option.key) }}
                </button>
              </div>
            </div>

            <div class="filter-type">
              <span class="filter-label">{{ $t('bulkModify.filters.charLevel') }}</span>
              <div class="filter-pills-wrap">
                <input
                  v-model="characterLevelFilter"
                  type="number"
                  class="filter-number-input"
                  min="1"
                  max="90"
                  placeholder="1-90"
                />
              </div>
            </div>

            <div class="filter-type">
              <span class="filter-label">{{ $t('bulkModify.filters.formStatus') }}</span>
              <div class="filter-pills-wrap">
                <button
                  type="button"
                  class="filter-pill"
                  :class="{ active: showUnfilledOnly }"
                  @click="showUnfilledOnly = !showUnfilledOnly"
                >
                  {{ $t('bulkModify.filters.unfilledOnly') }}
                </button>
              </div>
            </div>

            <div class="filter-type">
              <span class="filter-label">{{ $t('ownership.ownershipFilter') }}</span>
              <div class="filter-pills-wrap">
                <button
                  v-for="opt in ['all', 'owned', 'unowned'] as OwnershipFilter[]"
                  :key="`ownership-${opt}`"
                  type="button"
                  class="filter-pill"
                  :class="{ active: ownershipFilter === opt }"
                  @click="ownershipFilter = opt"
                >
                  {{
                    opt === 'all'
                      ? $t('ownership.filterAll')
                      : opt === 'owned'
                        ? $t('ownership.filterOwned')
                        : $t('ownership.filterUnowned')
                  }}
                </button>
              </div>
            </div>
          </div>

          <label class="select-all-row">
            <input
              ref="selectAllInput"
              type="checkbox"
              :checked="isAllFilteredSelected"
              @change="toggleAllFilteredSelection(($event.target as HTMLInputElement).checked)"
            />
            <span>{{ $t('bulkModify.selectAllFiltered') }}</span>
            <span class="visible-count"
              >{{ $t('bulkModify.visible') }}: {{ filteredStudents.length }}</span
            >
          </label>

          <div class="student-selection-grid">
            <button
              v-for="student in filteredStudents"
              :key="student.Id"
              type="button"
              class="student-tile"
              :class="{ selected: selectedIdSet.has(student.Id) }"
              :title="student.Name"
              @click="toggleStudentSelection(student.Id)"
            >
              <img
                class="student-icon"
                :src="getStudentIconUrl(student.Id)"
                :alt="student.Name"
                loading="lazy"
              />
              <span class="student-name">{{ student.Name }}</span>
              <span v-if="selectedIdSet.has(student.Id)" class="student-check">✓</span>
            </button>
          </div>

          <!-- Bulk ownership actions (left) + student search (right) -->
          <div class="selection-actions">
            <div class="ownership-buttons">
              <button
                type="button"
                class="ownership-btn ownership-btn--recruit"
                :disabled="selectedCount === 0 || isSubmitting"
                @click="bulkSetOwnership(true)"
              >
                {{ $t('ownership.markRecruited') }}
              </button>
              <button
                type="button"
                class="ownership-btn ownership-btn--unrecruit"
                :disabled="selectedCount === 0 || isSubmitting"
                @click="bulkSetOwnership(false)"
              >
                {{ $t('ownership.markNotRecruited') }}
              </button>
            </div>
            <input
              v-model="searchQuery"
              type="search"
              class="selection-search"
              :placeholder="$t('searchStudents')"
              :aria-label="$t('searchStudents')"
            />
          </div>
        </section>

        <section class="bulk-section">
          <div class="form-section-header">
            <h3 class="section-title">{{ $t('bulkModify.formInputs') }}</h3>
            <label class="target-toggle">
              <input type="checkbox" v-model="enableTargets" />
              <span>{{ $t('bulkModify.setSeparateTargets') }}</span>
            </label>
          </div>
          <p class="section-note">{{ $t('bulkModify.formNote') }}</p>

          <div class="form-grid">
            <!-- Bond -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.bond') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.bond"
                  type="number"
                  min="1"
                  max="100"
                  placeholder="1-100"
                />
              </div>
            </div>

            <!-- Character Level -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.characterLevel') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.characterLevel"
                  type="number"
                  min="1"
                  max="90"
                  placeholder="1-90"
                />
                <span v-if="enableTargets" class="field-arrow">→</span>
                <input
                  v-if="enableTargets"
                  v-model="fieldValues.characterLevelTarget"
                  type="number"
                  min="1"
                  max="90"
                  placeholder="Target"
                  class="target-input"
                />
              </div>
            </div>

            <!-- EX Skill -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.skillEx') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.skillEx"
                  type="number"
                  min="1"
                  max="5"
                  placeholder="1-5"
                />
                <span v-if="enableTargets" class="field-arrow">→</span>
                <input
                  v-if="enableTargets"
                  v-model="fieldValues.skillExTarget"
                  type="number"
                  min="1"
                  max="5"
                  placeholder="Target"
                  class="target-input"
                />
              </div>
            </div>

            <!-- Basic Skill -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.skillPublic') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.skillPublic"
                  type="number"
                  min="1"
                  max="10"
                  placeholder="1-10"
                />
                <span v-if="enableTargets" class="field-arrow">→</span>
                <input
                  v-if="enableTargets"
                  v-model="fieldValues.skillPublicTarget"
                  type="number"
                  min="1"
                  max="10"
                  placeholder="Target"
                  class="target-input"
                />
              </div>
            </div>

            <!-- Enhanced Skill -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.skillPassive') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.skillPassive"
                  type="number"
                  min="1"
                  max="10"
                  placeholder="1-10"
                />
                <span v-if="enableTargets" class="field-arrow">→</span>
                <input
                  v-if="enableTargets"
                  v-model="fieldValues.skillPassiveTarget"
                  type="number"
                  min="1"
                  max="10"
                  placeholder="Target"
                  class="target-input"
                />
              </div>
            </div>

            <!-- Sub Skill -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.skillExtraPassive') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.skillExtraPassive"
                  type="number"
                  min="1"
                  max="10"
                  placeholder="1-10"
                />
                <span v-if="enableTargets" class="field-arrow">→</span>
                <input
                  v-if="enableTargets"
                  v-model="fieldValues.skillExtraPassiveTarget"
                  type="number"
                  min="1"
                  max="10"
                  placeholder="Target"
                  class="target-input"
                />
              </div>
            </div>

            <!-- Equipment Slot 1 -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.equipmentSlot1') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.equipmentTierSlot1"
                  type="number"
                  min="0"
                  max="10"
                  placeholder="0-10"
                />
                <span v-if="enableTargets" class="field-arrow">→</span>
                <input
                  v-if="enableTargets"
                  v-model="fieldValues.equipmentTargetSlot1"
                  type="number"
                  min="0"
                  max="10"
                  placeholder="Target"
                  class="target-input"
                />
              </div>
            </div>

            <!-- Equipment Slot 2 -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.equipmentSlot2') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.equipmentTierSlot2"
                  type="number"
                  min="0"
                  max="10"
                  placeholder="0-10"
                />
                <span v-if="enableTargets" class="field-arrow">→</span>
                <input
                  v-if="enableTargets"
                  v-model="fieldValues.equipmentTargetSlot2"
                  type="number"
                  min="0"
                  max="10"
                  placeholder="Target"
                  class="target-input"
                />
              </div>
            </div>

            <!-- Equipment Slot 3 -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.equipmentSlot3') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.equipmentTierSlot3"
                  type="number"
                  min="0"
                  max="10"
                  placeholder="0-10"
                />
                <span v-if="enableTargets" class="field-arrow">→</span>
                <input
                  v-if="enableTargets"
                  v-model="fieldValues.equipmentTargetSlot3"
                  type="number"
                  min="0"
                  max="10"
                  placeholder="Target"
                  class="target-input"
                />
              </div>
            </div>

            <!-- Grade Level -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.gradeLevel') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.gradeLevel"
                  type="number"
                  min="1"
                  max="9"
                  placeholder="1-9"
                />
                <span
                  v-if="gradeStarDisplay"
                  class="grade-star-badge"
                  :class="{ gold: gradeStarDisplay.isGold, blue: !gradeStarDisplay.isGold }"
                >
                  <StarIcon width="16" height="16" />
                  <span class="grade-star-count">{{ gradeStarDisplay.starCount }}</span>
                </span>
              </div>
              <span v-if="gradeSkippedCount > 0" class="field-label" role="status">
                {{ $t('bulkModify.gradeSkipped', { count: gradeSkippedCount }) }}
              </span>
            </div>

            <div class="field-group">
              <label class="field-label" for="bulk-exclusive-weapon-level">
                {{ $t('exclusiveWeaponLevel') }}
              </label>
              <div class="field-inputs">
                <input
                  id="bulk-exclusive-weapon-level"
                  v-model="fieldValues.exclusiveWeaponLevel"
                  type="number"
                  min="1"
                  :max="MAX_WEAPON_LEVEL"
                  :placeholder="`1-${MAX_WEAPON_LEVEL}`"
                />
              </div>
              <span v-if="weaponLevelSkippedCount > 0" class="field-label" role="status">
                {{ $t('bulkModify.weaponLevelSkipped', { count: weaponLevelSkippedCount }) }}
              </span>
            </div>

            <!-- Potential Level -->
            <div class="field-group">
              <span class="field-label">{{ $t('bulkModify.fields.potentialLevel') }}</span>
              <div class="field-inputs">
                <input
                  v-model="fieldValues.potentialLevel"
                  type="number"
                  min="0"
                  max="25"
                  placeholder="0-25"
                />
              </div>
            </div>
          </div>
        </section>
      </div>

      <div class="bulk-modal-footer">
        <p v-if="overwriteCount > 0" class="overwrite-warning">
          {{ $t('bulkModify.overwriteWarningPrefix') }}{{ overwriteCount
          }}{{ $t('bulkModify.overwriteWarningSuffix') }}
        </p>

        <div class="footer-actions">
          <button class="footer-btn secondary" type="button" @click="emit('close')">
            {{ $t('cancel') }}
          </button>
          <button
            class="footer-btn primary"
            type="button"
            :disabled="isSubmitDisabled"
            :aria-busy="isSubmitting"
            @click="submitBulkModify"
          >
            <LoadingSpinner v-if="isSubmitting" small decorative />
            {{ isSubmitting ? $t('bulkModify.applying') : $t('bulkModify.apply') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bulk-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1200;
  background: rgba(0, 0, 0, 0.62);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.bulk-modal {
  width: min(1100px, 100%);
  max-height: 92vh;
  background: var(--background-primary);
  border-radius: 10px;
  border: 1px solid var(--border-color);
  box-shadow: 0 16px 30px rgba(0, 0, 0, 0.28);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.bulk-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-color);
}

.bulk-modal-title {
  margin: 0;
  font-size: 1.05rem;
  color: var(--text-primary);
}

.bulk-close-btn {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  width: 30px;
  height: 30px;
  border-radius: 999px;
  display: grid;
  place-items: center;
}

.bulk-close-btn:hover {
  color: var(--text-primary);
  background: var(--hover-bg);
}

.bulk-modal-content {
  padding: 14px 16px;
  overflow-y: auto;
  display: grid;
  gap: 14px;
}

.bulk-section {
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 12px;
  background: var(--background-secondary);
}

.selection-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.section-title {
  margin: 0;
  font-size: 0.98rem;
  color: var(--text-primary);
}

.selection-count {
  font-size: 0.86rem;
  color: var(--text-secondary);
}

.filters-grid {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: flex-start;
}

.filter-type {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 0 0 auto;
  min-width: 160px;
}

.filter-pills-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  min-height: 30px;
}

.filter-label {
  color: var(--text-secondary);
  font-size: 0.83rem;
  min-width: 90px;
}

.filter-pill {
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: var(--background-primary);
  color: var(--text-primary);
  padding: 4px 10px;
  cursor: pointer;
  font-size: 0.8rem;
}

.filter-pill.active {
  border-color: var(--accent-color);
  color: var(--accent-color);
}

.filter-number-input {
  height: 30px;
  width: 120px;
  padding: 0 8px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: var(--background-primary);
  color: var(--text-primary);
  font-size: 0.82rem;
}

@media (max-width: 640px) {
  .filters-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  .filter-type {
    min-width: 0;
  }
}

.filter-number-input:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 1px;
}

.select-all-row {
  margin-top: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.86rem;
  color: var(--text-secondary);
}

.visible-count {
  margin-left: auto;
}

.student-selection-grid {
  margin-top: 10px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(86px, 1fr));
  gap: 8px;
  max-height: 270px;
  overflow-y: auto;
  padding-right: 4px;
}

.student-tile {
  border: 1px solid var(--border-color);
  background: var(--background-primary);
  border-radius: 8px;
  padding: 6px 4px;
  cursor: pointer;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.student-tile.selected {
  border-color: var(--accent-color);
  box-shadow: 0 0 0 1px var(--accent-color) inset;
}

.student-icon {
  width: 46px;
  height: 46px;
  border-radius: 8px;
  object-fit: cover;
}

.student-name {
  font-size: 0.72rem;
  line-height: 1.1;
  text-align: center;
  color: var(--text-secondary);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.student-check {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: var(--accent-color);
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 0.72rem;
  font-weight: 700;
}

.form-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.target-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.82rem;
  color: var(--text-secondary);
  cursor: pointer;
  user-select: none;
}

.target-toggle input {
  accent-color: var(--accent-color);
}

.section-note {
  margin: 4px 0 10px;
  color: var(--text-secondary);
  font-size: 0.82rem;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.field-label {
  color: var(--text-secondary);
  font-size: 0.78rem;
}

.field-inputs {
  display: flex;
  align-items: center;
  gap: 6px;
}

.field-inputs input {
  height: 34px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: var(--background-primary);
  color: var(--text-primary);
  min-width: 0;
  flex: 1;
}

.field-inputs input:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 1px;
}

.field-arrow {
  color: var(--text-secondary);
  font-size: 0.82rem;
  flex-shrink: 0;
}

.target-input {
  flex: 1;
}

.grade-star-badge {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 0.78rem;
  font-weight: 700;
  line-height: 1;
}

.grade-star-badge.gold {
  color: var(--color-grade-gold);
  background: color-mix(in srgb, var(--color-grade-gold) 12%, transparent);
}

.grade-star-badge.blue {
  color: var(--color-grade-blue);
  background: color-mix(in srgb, var(--color-grade-blue) 12%, transparent);
}

.grade-star-count {
  font-size: 0.78rem;
}

.bulk-modal-footer {
  border-top: 1px solid var(--border-color);
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.overwrite-warning {
  margin: 0;
  font-size: 0.84rem;
  color: #ff8e8e;
}

.footer-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.footer-btn {
  height: 36px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  padding: 0 14px;
  cursor: pointer;
  font-weight: 600;
}

.footer-btn.secondary {
  background: var(--background-secondary);
  color: var(--text-primary);
}

.footer-btn.primary {
  background: var(--accent-color);
  color: #fff;
  border-color: var(--accent-color);
}

.footer-btn.primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Bulk ownership action buttons */
.selection-actions {
  margin-top: 10px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  align-items: center;
}

.ownership-buttons {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

/* Hug the right edge of its half rather than stretching the full column. */
.selection-search {
  justify-self: end;
  width: 100%;
  max-width: 240px;
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: var(--background-primary);
  color: var(--text-primary);
  font-size: 0.82rem;
}

.selection-search:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 1px;
}

/* Narrow: stack buttons over a full-width search. */
@media (max-width: 640px) {
  .selection-actions {
    grid-template-columns: 1fr;
  }

  .selection-search {
    justify-self: stretch;
    max-width: none;
  }
}

.ownership-btn {
  height: 32px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  padding: 0 14px;
  cursor: pointer;
  font-size: 0.82rem;
  font-weight: 500;
  transition:
    opacity 0.15s,
    border-color 0.15s;
}

.ownership-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.ownership-btn--recruit {
  background: rgba(80, 200, 120, 0.12);
  color: #4caf82;
  border-color: rgba(80, 200, 120, 0.3);
}

.ownership-btn--recruit:hover:not(:disabled) {
  border-color: #4caf82;
}

.ownership-btn--unrecruit {
  background: rgba(180, 120, 60, 0.12);
  color: #c8915a;
  border-color: rgba(180, 120, 60, 0.3);
}

.ownership-btn--unrecruit:hover:not(:disabled) {
  border-color: #c8915a;
}

@media (max-width: 768px) {
  .bulk-modal {
    max-height: 95vh;
    border-radius: 10px;
  }

  .bulk-modal-content {
    padding: 12px;
  }

  .filter-label {
    min-width: 70px;
  }

  .student-selection-grid {
    grid-template-columns: repeat(auto-fill, minmax(74px, 1fr));
  }

  .form-grid {
    grid-template-columns: 1fr;
  }

  .form-section-header {
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }
}
</style>
