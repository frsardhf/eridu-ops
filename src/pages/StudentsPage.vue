<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useStudentData } from '@/lib/hooks/useStudentData';
import { filterSecondaryStudents } from '@/lib/constants/linkedStudents';
import ToolsRail from '@/components/students/ToolsRail.vue';
import SearchNavbar from '@/components/navbar/SearchNavbar.vue';
import StudentGrid from '@/components/students/StudentGrid.vue';
import DataLoadErrorBanner from '@/components/shared/DataLoadErrorBanner.vue';
import LoadingSpinner from '@/components/shared/LoadingSpinner.vue';
import StudentModal from '@/components/students/modal/StudentModal.vue';

// Tool modals are user-triggered and behind v-if, so each loads as its own
// chunk on first open instead of weighing down the page bundle.
const BulkModifyStudentsModal = defineAsyncComponent(
  () => import('@/components/students/tools/BulkModifyStudentsModal.vue'),
);
const StudentScanImportModal = defineAsyncComponent(
  () => import('@/components/students/tools/StudentScanImportModal.vue'),
);
const BondUpdateModal = defineAsyncComponent(
  () => import('@/components/students/tools/BondUpdateModal.vue'),
);
const DeckBuilderModal = defineAsyncComponent(
  () => import('@/components/students/tools/DeckBuilderModal.vue'),
);
const EquipmentFarmingModal = defineAsyncComponent(
  () => import('@/components/students/tools/EquipmentFarmingModal.vue'),
);
const PlanHistoryModal = defineAsyncComponent(
  () => import('@/components/students/tools/PlanHistoryModal.vue'),
);
const GlobalInventoryModal = defineAsyncComponent(
  () => import('@/components/inventory/GlobalInventoryModal.vue'),
);
import { SortOption } from '@/types/header';
import { StudentFilters } from '@/types/filter';
import { ModalOriginRect } from '@/types/modal';
import { StudentProps } from '@/types/student';
import { enrichStudentWithGifts } from '@/lib/utils/studentDataHydrationUtils';
import { useAnalytics } from '@/lib/hooks/useAnalytics';

const {
  studentData,
  favoredGift,
  giftBoxData,
  searchQuery,
  sortedStudentsArray,
  ownedStudentsArray,
  unownedStudentsArray,
  setSortOption,
  currentSort,
  sortDirection,
  updateSearchQuery,
  toggleDirection,
  isPinnedMode,
  togglePinnedMode,
  activeFilters,
  availableSchools,
  setStudentFilters,
  clearStudentFilters,
  isReady,
  isLoading,
} = useStudentData();
const isInitialLoading = computed(
  () => isLoading.value && Object.keys(studentData.value).length === 0,
);
const { track } = useAnalytics();

const selectedStudent = ref<StudentProps | null>(null);
const isModalVisible = ref(false);
const isBulkModifyModalVisible = ref(false);
const isStudentScanImportVisible = ref(false);
const isBondUpdateVisible = ref(false);
const isDeckBuilderVisible = ref(false);
const isInventoryModalVisible = ref(false);
const inventoryInitialTab = ref<'items' | 'equipment'>('items');
const isEquipmentFarmingVisible = ref(false);
const isPlanHistoryVisible = ref(false);

function openInventoryFromFarming() {
  isEquipmentFarmingVisible.value = false;
  inventoryInitialTab.value = 'equipment';
  isInventoryModalVisible.value = true;
  track({ name: 'feature_opened', feature: 'inventory', action: 'opened' });
}

const modalOriginRect = ref<ModalOriginRect | null>(null);
const allStudentsArray = computed<StudentProps[]>(() => {
  return filterSecondaryStudents(Object.values(studentData.value)).sort(
    (a, b) => (a.DefaultOrder ?? a.Id) - (b.DefaultOrder ?? b.Id),
  );
});

// Prepare student for modal: attach favored Gifts/Boxes from the per-student maps.
function prepareStudentForModal(student: StudentProps): StudentProps {
  return enrichStudentWithGifts(student, favoredGift.value, giftBoxData.value);
}

// Event handlers
function openModal(payload: { student: StudentProps; originRect: ModalOriginRect | null }) {
  selectedStudent.value = prepareStudentForModal(payload.student);
  modalOriginRect.value = payload.originRect;
  isModalVisible.value = true;
  track({ name: 'feature_opened', feature: 'student_modal', action: 'opened' });
}

function closeModal() {
  isModalVisible.value = false;
  modalOriginRect.value = null;
  selectedStudent.value = null;
}

function handleNavigate(student: StudentProps) {
  selectedStudent.value = prepareStudentForModal(student);
}

// --- Reverse deep-link from /bonds?focus=<id> back to /students ---
const route = useRoute();
const router = useRouter();

async function openModalFromQuery() {
  const focusParam = route.query.focus;
  const focusId = typeof focusParam === 'string' ? parseInt(focusParam, 10) : NaN;
  if (!Number.isFinite(focusId)) return;

  const student = studentData.value[focusId];
  if (!student) {
    router.replace({ path: '/students', query: {} });
    return;
  }

  await nextTick();
  openModal({ student, originRect: null });
  router.replace({ path: '/students', query: {} });
}

onMounted(() => {
  if (isReady.value) {
    openModalFromQuery();
  } else {
    const stop = watch(isReady, (v) => {
      if (v) {
        stop();
        openModalFromQuery();
      }
    });
  }
});

function handleSearchUpdate(value: string) {
  updateSearchQuery(value);
}

function updateSortOption(option: SortOption) {
  setSortOption(option);
  track({ name: 'setting_changed', feature: 'navigation', action: 'changed' });
}

function handleToggleDirection() {
  toggleDirection();
  track({ name: 'setting_changed', feature: 'navigation', action: 'changed' });
}

function handleUpdateFilter(key: keyof StudentFilters, value: StudentFilters[typeof key]) {
  setStudentFilters(key, value);
  track({ name: 'filter_changed', feature: 'navigation', action: 'changed' });
}

function handleClearFilters() {
  clearStudentFilters();
  track({ name: 'filter_changed', feature: 'navigation', action: 'reset' });
}

function toggleStudentPins(): void {
  togglePinnedMode();
  track({ name: 'filter_changed', feature: 'navigation', action: 'changed' });
}

function openBulkModify(): void {
  isBulkModifyModalVisible.value = true;
  track({ name: 'feature_opened', feature: 'bulk_modify', action: 'opened' });
}

function openStudentScanImport(): void {
  isStudentScanImportVisible.value = true;
}

function openDeckBuilder(): void {
  isDeckBuilderVisible.value = true;
  track({ name: 'feature_opened', feature: 'deck_builder', action: 'opened' });
}

function openInventory(): void {
  isInventoryModalVisible.value = true;
  track({ name: 'feature_opened', feature: 'inventory', action: 'opened' });
}

function openBondUpdate(): void {
  isBondUpdateVisible.value = true;
  track({ name: 'feature_opened', feature: 'bond_update', action: 'opened' });
}

function openEquipmentFarming(): void {
  isEquipmentFarmingVisible.value = true;
  track({ name: 'feature_opened', feature: 'equipment_farming', action: 'opened' });
}

function openPlanHistory(): void {
  isPlanHistoryVisible.value = true;
}

function handlePlanRestored(): void {
  closeModal();
}
</script>

<template>
  <div class="student-list-container">
    <SearchNavbar
      :search-query="searchQuery"
      :current-sort="currentSort"
      :sort-direction="sortDirection"
      :is-pinned-mode="isPinnedMode"
      :filters="activeFilters"
      :available-schools="availableSchools"
      @update:search-query="handleSearchUpdate"
      @update-sort="updateSortOption"
      @toggle-direction="handleToggleDirection"
      @toggle-pinned="toggleStudentPins"
      @update-filter="handleUpdateFilter"
      @clear-filters="handleClearFilters"
    />

    <ToolsRail
      @open-bulk-modify="openBulkModify"
      @open-student-scan="openStudentScanImport"
      @open-deck-builder="openDeckBuilder"
      @open-inventory="openInventory"
      @open-bond-update="openBondUpdate"
      @open-equipment-farming="openEquipmentFarming"
      @open-plan-history="openPlanHistory"
    />

    <DataLoadErrorBanner />

    <!-- No grid-level :key here: both v-for sections key by student.Id, so sort/
         search/filter changes diff in place instead of remounting every card. -->
    <LoadingSpinner v-if="isInitialLoading" block />
    <StudentGrid
      v-else
      :students-array="ownedStudentsArray"
      :unowned-students-array="unownedStudentsArray"
      @open-modal="openModal"
    />

    <Transition name="student-modal-shell" appear>
      <StudentModal
        v-if="isModalVisible && selectedStudent"
        :student="selectedStudent"
        :origin-rect="modalOriginRect"
        :isVisible="isModalVisible"
        :studentsArray="sortedStudentsArray"
        @close="closeModal"
        @navigate="handleNavigate"
      />
    </Transition>

    <GlobalInventoryModal
      v-if="isInventoryModalVisible"
      :initial-tab="inventoryInitialTab"
      @close="
        isInventoryModalVisible = false;
        inventoryInitialTab = 'items';
      "
    />

    <BulkModifyStudentsModal
      v-if="isBulkModifyModalVisible"
      :students="allStudentsArray"
      @close="isBulkModifyModalVisible = false"
    />

    <StudentScanImportModal
      v-if="isStudentScanImportVisible"
      @close="isStudentScanImportVisible = false"
    />

    <BondUpdateModal
      v-if="isBondUpdateVisible"
      :students="allStudentsArray"
      @close="isBondUpdateVisible = false"
    />

    <DeckBuilderModal
      v-if="isDeckBuilderVisible"
      :students="allStudentsArray"
      @close="isDeckBuilderVisible = false"
    />

    <EquipmentFarmingModal
      v-if="isEquipmentFarmingVisible"
      @close="isEquipmentFarmingVisible = false"
      @open-inventory="openInventoryFromFarming"
    />

    <PlanHistoryModal
      v-if="isPlanHistoryVisible"
      :students="allStudentsArray"
      @close="isPlanHistoryVisible = false"
      @restored="handlePlanRestored"
    />
  </div>
</template>

<style scoped>
.student-list-container {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background-color: var(--background-primary);
  display: flex;
  flex-direction: column;
}
</style>
