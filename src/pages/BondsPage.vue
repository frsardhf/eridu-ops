<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, defineAsyncComponent } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { useStudentData } from '@/lib/hooks/useStudentData';
import { useBondsTracked } from '@/lib/hooks/useBondsTracked';
import { getSettings, updateSetting } from '@/lib/utils/settingsStorage';
import { studentDataStore } from '@/lib/stores/studentStore';
import GlobalNavbar from '@/components/navbar/GlobalNavbar.vue';
import StudentStrip from '@/components/shared/StudentStrip.vue';
import BondsStudentEditor from '@/components/bonds/BondsStudentEditor.vue';
import BondsStudentPicker from '@/components/bonds/BondsStudentPicker.vue';
import DataLoadErrorBanner from '@/components/shared/DataLoadErrorBanner.vue';
import LoadingSpinner from '@/components/shared/LoadingSpinner.vue';
import { computeStudentBondExpTotal } from '@/lib/utils/bondExpUtils';
import { getBondGiftBoxQuantities } from '@/lib/utils/bondGiftUtils';
import { getResourceDataByIdSync } from '@/lib/stores/resourceCacheStore';
import { enrichStudentWithGifts } from '@/lib/utils/studentDataHydrationUtils';
import { $t } from '@/locales';
import { useAnalytics } from '@/lib/hooks/useAnalytics';
import type { StudentProps } from '@/types/student';

// Lazy in every importer (here, StudentsPage, StudentModal) so the inventory
// modal + ResourceGrid subtree split into one shared on-demand chunk.
const GlobalInventoryModal = defineAsyncComponent(
  () => import('@/components/inventory/GlobalInventoryModal.vue'),
);

const route = useRoute();
const router = useRouter();
const { studentData, favoredGift, giftBoxData, isReady, isLoading } = useStudentData();
const isInitialLoading = computed(
  () => isLoading.value && Object.keys(studentData.value).length === 0,
);
const { trackedIds, removeStudent, seedIfNeeded } = useBondsTracked();
const { track } = useAnalytics();

// --- Layout (tabs/cards) ---
const layout = ref<'tabs' | 'cards'>(getSettings().bondsLayout);
const activeEditor = ref<InstanceType<typeof BondsStudentEditor> | null>(null);
const cardEditors = ref<InstanceType<typeof BondsStudentEditor>[]>([]);
let isSavingEditors = false;

async function saveEditorsBeforeLeaving(): Promise<boolean> {
  if (isSavingEditors) return false;
  isSavingEditors = true;
  try {
    const editors = activeEditor.value ? [activeEditor.value] : cardEditors.value;
    await Promise.all(editors.map((editor) => editor.saveBeforeClose()));
    return true;
  } catch (error) {
    console.error('Failed to save bond changes before leaving:', error);
    window.alert($t('saveChangesFailed'));
    return false;
  } finally {
    isSavingEditors = false;
  }
}

onBeforeRouteLeave(saveEditorsBeforeLeaving);

async function setLayout(next: 'tabs' | 'cards') {
  if (next === layout.value || !(await saveEditorsBeforeLeaving())) return;
  layout.value = next;
}

watch(layout, (v) => {
  updateSetting('bondsLayout', v);
  track({ name: 'setting_changed', feature: 'bond_planner', action: 'changed' });
});

// --- Picker modal ---
const showPicker = ref(false);

// --- Inventory modal ---
const showInventory = ref(false);

// --- Per-student "collapsed" state (not persisted; session-only) ---
// Independent of `bondsTrackedStudents`: hides the editor body but leaves
// the student in the tracked list. Same behaviour across cards/tabs views.
const collapsedIds = ref<Set<number>>(new Set());

function isCollapsed(id: number): boolean {
  return collapsedIds.value.has(id);
}

function toggleCollapsed(id: number): void {
  const next = new Set(collapsedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  collapsedIds.value = next;
}

// Sort: total bond EXP descending (most planned first), tie-break by current bond desc.
// EXP comes from `computeStudentBondExpTotal` so new EXP contributors only need
// to be added in that utility: sort updates automatically.
const trackedStudents = computed<StudentProps[]>(() => {
  const enriched = trackedIds.value
    .map((id) => studentData.value[id])
    .filter((s): s is StudentProps => !!s && studentDataStore.value[s.Id]?.isOwned !== false)
    .map((s) => enrichStudentWithGifts(s, favoredGift.value, giftBoxData.value));

  return enriched
    .map((s) => {
      const form = studentDataStore.value[s.Id];
      const exp = computeStudentBondExpTotal({
        favoredGifts: s.Gifts,
        giftBoxes: s.Boxes,
        giftFormData: form?.giftFormData,
        boxFormData: getBondGiftBoxQuantities(
          form?.boxFormData,
          form?.nonFavorGiftsMap,
          (id) => getResourceDataByIdSync(id)?.Rarity,
        ),
        otherExp: form?.otherExpData,
      });
      const bond = form?.bondDetailData?.currentBond ?? 1;
      return { student: s, exp, bond };
    })
    .sort((a, b) => {
      if (a.exp !== b.exp) return b.exp - a.exp;
      return b.bond - a.bond;
    })
    .map((x) => x.student);
});

// --- Active tab (tabs layout) ---
const activeStudentId = ref<number | null>(null);

const activeStudent = computed<StudentProps | null>(() => {
  if (layout.value !== 'tabs') return null;
  const list = trackedStudents.value;
  if (!list.length) return null;
  const found = activeStudentId.value ? list.find((s) => s.Id === activeStudentId.value) : null;
  return found ?? list[0];
});

watch(trackedStudents, (list) => {
  if (!list.length) {
    activeStudentId.value = null;
    return;
  }
  if (!activeStudentId.value || !list.some((s) => s.Id === activeStudentId.value)) {
    activeStudentId.value = list[0].Id;
  }
});

// --- Deep-link support: /bonds?focus=<id> ---
onMounted(async () => {
  if (!isReady.value) {
    await new Promise<void>((resolve) => {
      const stop = watch(isReady, (v) => {
        if (v) {
          stop();
          resolve();
        }
      });
    });
  }

  seedIfNeeded();

  const focusParam = route.query.focus;
  const focusId = typeof focusParam === 'string' ? parseInt(focusParam, 10) : NaN;
  if (Number.isFinite(focusId) && trackedIds.value.includes(focusId)) {
    activeStudentId.value = focusId;
    if (layout.value === 'cards') {
      // Wait for Vue to render the card slot, then give the browser a beat to
      // settle async reflows (NEXON font swap inside MetaHeader, lazy gift
      // icons inside the cards row). A smooth-scroll animation locks in to
      // the position at the moment it starts; if cards above the target
      // grow mid-animation, the viewport lands above the actual target
      // (looks like "scrolled to the previous student"). Instant scroll
      // after the settle delay sidesteps that race entirely.
      await nextTick();
      await new Promise((resolve) => setTimeout(resolve, 150));
      const el = document.getElementById(`bonds-card-${focusId}`);
      if (el) el.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  } else if (trackedStudents.value.length) {
    activeStudentId.value = trackedStudents.value[0].Id;
  }

  if (focusParam !== undefined) {
    router.replace({ path: '/bonds', query: {} });
  }
});

async function onSelectStudent(s: StudentProps) {
  if (s.Id === activeStudent.value?.Id || !(await saveEditorsBeforeLeaving())) return;
  activeStudentId.value = s.Id;
}

async function onRemoveStudent(id: number) {
  if (!(await saveEditorsBeforeLeaving())) return;
  removeStudent(id);
  track({ name: 'plan_action', feature: 'bond_planner', action: 'untracked' });
}

function openStudentPicker(): void {
  showPicker.value = true;
  track({ name: 'feature_opened', feature: 'bond_planner', action: 'opened' });
}

function openInventory(): void {
  showInventory.value = true;
  track({ name: 'feature_opened', feature: 'inventory', action: 'opened' });
}
</script>

<template>
  <div class="bonds-page">
    <GlobalNavbar />

    <main class="bonds-body">
      <DataLoadErrorBanner />

      <div class="bonds-toolbar">
        <button type="button" class="bonds-btn primary" @click="openStudentPicker">
          + {{ $t('addStudent') }}
        </button>

        <button type="button" class="bonds-btn inventory-btn" @click="openInventory">
          <svg viewBox="0 0 24 24" width="16" height="16">
            <path
              fill="currentColor"
              d="M20 2H4c-1 0-2 .9-2 2v3.01c0 .72.43 1.34 1 1.69V20c0 1.1 1.1 2 2 2h14c.9 0 2-.9 2-2V8.7c.57-.35 1-.97 1-1.69V4c0-1.1-1-2-2-2zm-5 12H9v-2h6v2zm5-7H4V4h16v3z"
            />
          </svg>
          {{ $t('inventory') }}
        </button>

        <div class="bonds-layout-toggle" role="tablist" aria-label="Layout">
          <button
            type="button"
            class="bonds-layout-btn"
            :class="{ active: layout === 'tabs' }"
            role="tab"
            :aria-selected="layout === 'tabs'"
            @click="setLayout('tabs')"
          >
            {{ $t('layoutTabs') }}
          </button>
          <button
            type="button"
            class="bonds-layout-btn"
            :class="{ active: layout === 'cards' }"
            role="tab"
            :aria-selected="layout === 'cards'"
            @click="setLayout('cards')"
          >
            {{ $t('layoutCards') }}
          </button>
        </div>
      </div>

      <LoadingSpinner v-if="isInitialLoading" block />
      <div v-else-if="isReady && !trackedStudents.length" class="bonds-empty">
        <p>{{ $t('noTrackedStudents') }}</p>
        <button type="button" class="bonds-btn primary" @click="openStudentPicker">
          + {{ $t('addStudent') }}
        </button>
      </div>

      <!-- Tabs layout: strip + single active student -->
      <template v-else-if="layout === 'tabs'">
        <StudentStrip
          class="bonds-strip"
          :students="trackedStudents"
          :active-student-id="activeStudent?.Id"
          @select-student="onSelectStudent"
        />

        <div v-if="activeStudent" :key="activeStudent.Id" class="bonds-active">
          <BondsStudentEditor
            ref="activeEditor"
            :student="activeStudent"
            :collapsed="isCollapsed(activeStudent.Id)"
          />
          <div class="bonds-actions">
            <button
              type="button"
              class="bonds-btn ghost"
              @click="toggleCollapsed(activeStudent.Id)"
            >
              {{ isCollapsed(activeStudent.Id) ? $t('showEditor') : $t('hideEditor') }}
            </button>
            <button
              type="button"
              class="bonds-btn ghost"
              :title="$t('untrackTooltip')"
              @click="onRemoveStudent(activeStudent.Id)"
            >
              {{ $t('untrack') }}
            </button>
          </div>
        </div>
      </template>

      <!-- Cards layout: vertical list of editors -->
      <template v-else>
        <div class="bonds-cards">
          <div
            v-for="s in trackedStudents"
            :key="s.Id"
            :id="`bonds-card-${s.Id}`"
            class="bonds-card-slot"
          >
            <BondsStudentEditor ref="cardEditors" :student="s" :collapsed="isCollapsed(s.Id)" />
            <div class="bonds-actions">
              <button type="button" class="bonds-btn ghost" @click="toggleCollapsed(s.Id)">
                {{ isCollapsed(s.Id) ? $t('showEditor') : $t('hideEditor') }}
              </button>
              <button
                type="button"
                class="bonds-btn ghost"
                :title="$t('untrackTooltip')"
                @click="onRemoveStudent(s.Id)"
              >
                {{ $t('untrack') }}
              </button>
            </div>
          </div>
        </div>
      </template>
    </main>

    <BondsStudentPicker v-if="showPicker" @close="showPicker = false" />
    <GlobalInventoryModal v-if="showInventory" @close="showInventory = false" />
  </div>
</template>

<style scoped>
.bonds-page {
  position: fixed;
  inset: 0;
  background-color: var(--background-primary);
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.bonds-body {
  flex: 1;
  overflow: auto;
  padding: 16px;
  max-width: 1280px;
  width: 100%;
  margin: 0 auto;
  box-sizing: border-box;
}

.bonds-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}

.bonds-btn {
  padding: 5px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: var(--background-primary);
  color: var(--text-primary);
  font-weight: 600;
  font-size: 0.9rem;
  cursor: pointer;
  transition:
    border-color 0.15s,
    color 0.15s,
    background-color 0.15s;
}

.bonds-btn.primary {
  border-color: var(--accent-color);
  color: var(--accent-color);
}

.bonds-btn.inventory-btn {
  display: flex;
  align-items: center;
  gap: 6px;
}

.bonds-btn.primary:hover {
  background-color: color-mix(in srgb, var(--accent-color) 12%, transparent);
}

.bonds-btn.ghost:hover {
  border-color: var(--color-negative);
  color: var(--color-negative);
}

.bonds-layout-toggle {
  display: inline-flex;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  overflow: hidden;
  margin-left: auto;
}

.bonds-layout-btn {
  padding: 6px 14px;
  background: var(--background-primary);
  border: none;
  color: var(--text-secondary);
  font-weight: 600;
  font-size: 0.85rem;
  cursor: pointer;
  transition:
    color 0.15s,
    background-color 0.15s;
}

.bonds-layout-btn.active {
  color: var(--accent-color);
  background-color: color-mix(in srgb, var(--accent-color) 12%, transparent);
}

.bonds-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 48px 16px;
  text-align: center;
  color: var(--text-secondary);
}

.bonds-strip {
  margin-bottom: 12px;
}

/* StudentStrip ships with `border-top` only (for its modal-footer placement);
   on BondsPage we want it to read as a contained card, so override to a full
   border + rounded corners on both states (collapsed indicator + expanded). */
.bonds-strip :deep(.strip-indicator),
.bonds-strip :deep(.student-strip) {
  border: 1px solid var(--border-color);
  border-radius: 10px;
}

.bonds-active {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bonds-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.bonds-cards {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.bonds-card-slot {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
</style>
