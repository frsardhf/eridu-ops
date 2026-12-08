<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import StudentScanReview from './StudentScanReview.vue';
import {
  useStudentScanImport,
  type StudentScanImportPreview,
  type StudentScanImportResult,
} from '@/lib/hooks/useStudentScanImport';
import {
  STUDENT_SCAN_CATEGORIES,
  studentScanCategory,
  type StudentScanCategory,
} from '@/lib/constants/studentScanFields';
import { getStudentIconUrl } from '@/lib/utils/iconUtils';
import { $t } from '@/locales';

const emit = defineEmits<{ close: [] }>();
const { previewScan, scopeScanPreview, applyScan } = useStudentScanImport();
const dialogRef = ref<HTMLElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const stepHeadingRef = ref<HTMLElement | null>(null);
const preview = shallowRef<StudentScanImportPreview | null>(null);
const result = shallowRef<StudentScanImportResult | null>(null);
const selectedIds = ref<number[]>([]);
const expandedStudents = ref(new Set<number>());
const searchQuery = ref('');
const selectedCategories = ref<StudentScanCategory[]>([]);
const applySelectedFields = ref(false);
const fileName = ref('');
const busy = ref(false);
const isDragging = ref(false);
const error = ref('');
const step = ref<'file' | 'review' | 'done'>('file');
let previousFocus: HTMLElement | null = null;

const fieldScopeActive = computed(
  () => applySelectedFields.value && selectedCategories.value.length > 0,
);
const activePreview = computed(() => {
  if (!preview.value || !fieldScopeActive.value) return preview.value;
  return scopeScanPreview(preview.value, selectedCategories.value);
});
const activeRows = computed(
  () => new Map(activePreview.value?.students.map((row) => [row.studentId, row])),
);
const applicableStudents = computed(
  () => activePreview.value?.students.filter((row) => row.canApply) ?? [],
);
const selectedIdSet = computed(() => new Set(selectedIds.value));
const selectedStudents = computed(() =>
  applicableStudents.value.filter((row) => selectedIdSet.value.has(row.studentId)),
);
const scopeLabel = computed(() =>
  STUDENT_SCAN_CATEGORIES.filter((category) => selectedCategories.value.includes(category))
    .map((category) => $t(`studentScan.filters.${category}`))
    .join(', '),
);

function matchesCategory(field: string): boolean {
  const category = studentScanCategory(field);
  return category !== undefined && selectedCategories.value.includes(category);
}

const reviewRows = computed(() =>
  (preview.value?.students ?? []).map((row) => {
    const activeRow = activeRows.value.get(row.studentId);
    const fields = row.review?.fields ?? [];
    const hasCategories = selectedCategories.value.length > 0;
    const activeReview = activeRow?.review;
    const inlineFields = activeReview?.fields.filter(
      ({ field, status }) => !status && (!hasCategories || matchesCategory(field)),
    );
    const toReview = fields.filter(
      ({ status, saved, scanned }) =>
        status || (typeof saved === 'number' && typeof scanned === 'number' && scanned < saved),
    ).length;
    const detailsFields = hasCategories
      ? [...fields].sort(
          (left, right) =>
            Number(matchesCategory(right.field)) - Number(matchesCategory(left.field)),
        )
      : fields;

    return {
      ...row,
      canApply: activeRow?.canApply ?? false,
      warnings: activeRow?.warnings ?? row.warnings,
      refreshedAt: activeRow?.changes.some(({ field }) => field === 'observedAt') ?? false,
      inlineReview:
        activeReview && inlineFields?.length
          ? { ...activeReview, fields: inlineFields }
          : undefined,
      detailsReview:
        row.review && fields.length ? { ...row.review, fields: detailsFields } : undefined,
      toReview,
      retainsValues: fields.some(({ status, saved }) => status && saved !== null),
    };
  }),
);
const searchTerm = computed(() => searchQuery.value.normalize('NFKC').trim().toLowerCase());
const hasReviewFilters = computed(
  () => searchTerm.value.length > 0 || selectedCategories.value.length > 0,
);
const visibleRows = computed(() => {
  if (!hasReviewFilters.value) return reviewRows.value;
  const query = searchTerm.value;
  const idQuery = query.replace(/^#\s*/, '');
  return reviewRows.value.filter((row) => {
    const matchesSearch =
      row.name.normalize('NFKC').toLowerCase().includes(query) ||
      (idQuery && String(row.studentId).includes(idQuery));
    return (
      matchesSearch &&
      (selectedCategories.value.length === 0 ||
        row.review?.fields.some(({ field, status }) => !status && matchesCategory(field)))
    );
  });
});
const visibleApplicableStudents = computed(() => visibleRows.value.filter((row) => row.canApply));
const hiddenSelectedCount = computed(() => {
  const visibleIds = new Set(visibleRows.value.map((row) => row.studentId));
  return selectedStudents.value.filter((row) => !visibleIds.has(row.studentId)).length;
});
const changeCount = computed(() =>
  (activePreview.value?.students ?? []).reduce(
    (total, row) => total + (row.review?.fields.filter(({ status }) => !status).length ?? 0),
    0,
  ),
);
const allSelected = computed(
  () =>
    applicableStudents.value.length > 0 &&
    selectedStudents.value.length === applicableStudents.value.length,
);

function close(): void {
  if (!busy.value) emit('close');
}

async function focusStep(): Promise<void> {
  await nextTick();
  stepHeadingRef.value?.focus();
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formatChangeCount(count: number): string {
  return $t(count === 1 ? 'studentScan.differenceCountOne' : 'studentScan.differenceCount', {
    count,
  });
}

function toggleDetails(studentId: number, event: Event): void {
  if ((event.currentTarget as HTMLDetailsElement).open) expandedStudents.value.add(studentId);
  else expandedStudents.value.delete(studentId);
}

function clearCategories(): void {
  selectedCategories.value = [];
  applySelectedFields.value = false;
}

function toggleCategory(category: StudentScanCategory): void {
  selectedCategories.value = selectedCategories.value.includes(category)
    ? selectedCategories.value.filter((selected) => selected !== category)
    : [...selectedCategories.value, category];
  if (!selectedCategories.value.length) applySelectedFields.value = false;
}

async function readFiles(files: FileList | undefined | null): Promise<void> {
  if (busy.value || !files?.length) return;
  const file = files[0];
  if (files.length !== 1 || (!/\.json$/i.test(file.name) && file.type !== 'application/json')) {
    error.value = $t('studentScan.chooseOneJsonFile');
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const nextPreview = await previewScan(await file.text());
    preview.value = nextPreview;
    expandedStudents.value.clear();
    searchQuery.value = '';
    clearCategories();
    fileName.value = file.name;
    selectedIds.value = nextPreview.students
      .filter((row) => row.canApply)
      .map((row) => row.studentId);
    step.value = 'review';
    await focusStep();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : $t('studentScan.readError');
  } finally {
    busy.value = false;
  }
}

function handleFileSelect(event: Event): void {
  const input = event.target as HTMLInputElement;
  void readFiles(input.files);
  input.value = '';
}

function handleDragOver(event: DragEvent): void {
  const transfer = event.dataTransfer;
  if (!transfer?.types.includes('Files')) return;
  transfer.dropEffect = busy.value ? 'none' : 'copy';
  isDragging.value = !busy.value;
}

function handleDragLeave(event: DragEvent): void {
  const zone = event.currentTarget as HTMLElement;
  if (!(event.relatedTarget instanceof Node) || !zone.contains(event.relatedTarget)) {
    isDragging.value = false;
  }
}

function handleDrop(event: DragEvent): void {
  isDragging.value = false;
  void readFiles(event.dataTransfer?.files);
}

function toggleAll(event: Event): void {
  selectedIds.value = (event.target as HTMLInputElement).checked
    ? applicableStudents.value.map((row) => row.studentId)
    : [];
}

function selectVisibleOnly(): void {
  selectedIds.value = visibleApplicableStudents.value.map((row) => row.studentId);
}

function toggleStudent(studentId: number, event: Event): void {
  selectedIds.value = (event.target as HTMLInputElement).checked
    ? [...selectedIds.value, studentId]
    : selectedIds.value.filter((id) => id !== studentId);
}

async function apply(): Promise<void> {
  const prepared = activePreview.value;
  if (!prepared || !selectedStudents.value.length || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    result.value = await applyScan(
      prepared,
      selectedStudents.value.map((row) => row.studentId),
    );
    step.value = 'done';
    await focusStep();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : $t('studentScan.applyError');
  } finally {
    busy.value = false;
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close();
    return;
  }
  if (event.key !== 'Tab') return;
  const elements = Array.from(
    dialogRef.value?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), summary, [tabindex="0"]',
    ) ?? [],
  ).filter((element) => element.getClientRects().length > 0);
  const first = elements[0];
  const last = elements[elements.length - 1];
  if (!first || !last) {
    event.preventDefault();
    dialogRef.value?.focus();
  } else if (
    event.shiftKey &&
    (document.activeElement === first || !elements.includes(document.activeElement as HTMLElement))
  ) {
    event.preventDefault();
    last.focus();
  } else if (
    !event.shiftKey &&
    (document.activeElement === last || !elements.includes(document.activeElement as HTMLElement))
  ) {
    event.preventDefault();
    first.focus();
  }
}

onMounted(() => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  fileInputRef.value?.focus();
});
onUnmounted(() => previousFocus?.focus());
</script>

<template>
  <div class="scan-backdrop" @click.self="close" @dragover.prevent @drop.prevent>
    <section
      ref="dialogRef"
      class="scan-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-scan-title"
      :aria-describedby="step === 'file' ? 'student-scan-description' : undefined"
      :aria-busy="busy"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <header class="scan-header">
        <h2 id="student-scan-title">{{ $t('studentScan.title') }}</h2>
        <button
          class="icon-button"
          type="button"
          :aria-label="$t('close')"
          :disabled="busy"
          @click="close"
        >
          ×
        </button>
      </header>

      <div class="scan-body">
        <p v-if="step === 'file'" id="student-scan-description" class="scan-description">
          {{ $t('studentScan.description') }}
        </p>
        <div v-if="error" class="scan-error" role="alert">{{ error }}</div>

        <template v-if="step !== 'done'">
          <div
            class="scan-dropzone"
            :class="{
              'scan-dropzone--active': isDragging,
              'scan-dropzone--compact': step === 'review',
            }"
            @dragover.prevent="handleDragOver"
            @dragleave="handleDragLeave"
            @drop.prevent="handleDrop"
          >
            <p v-if="step === 'file'" id="student-scan-drop-hint" class="scan-drop-hint">
              {{ $t('dragDropFile') }}
            </p>
            <template v-else>
              <span class="file-name">{{ fileName }}</span>
              <button
                type="button"
                class="secondary-button scan-replace-file"
                :disabled="busy"
                @click="fileInputRef?.click()"
              >
                {{ $t('studentScan.replaceFile') }}
              </button>
            </template>
            <input
              v-show="step === 'file'"
              id="student-scan-file"
              ref="fileInputRef"
              class="scan-file"
              type="file"
              accept=".json,application/json"
              :aria-label="$t('studentScan.chooseFile')"
              :aria-describedby="step === 'file' ? 'student-scan-drop-hint' : undefined"
              :disabled="busy"
              @change="handleFileSelect"
            />
          </div>
          <p v-if="busy && step === 'file'" role="status">{{ $t('studentScan.reading') }}</p>
        </template>

        <template v-if="preview && step === 'review'">
          <div class="scan-review-heading">
            <h3 ref="stepHeadingRef" tabindex="-1">{{ $t('studentScan.previewTitle') }}</h3>
            <ul class="scan-counts" aria-live="polite">
              <li>{{ $t('studentScan.matchedCount', { count: preview.students.length }) }}</li>
              <li>{{ formatChangeCount(changeCount) }}</li>
              <li>{{ $t('studentScan.skippedRowsCount', { count: preview.skippedRows }) }}</li>
            </ul>
          </div>
          <div v-if="preview.warnings.length" class="scan-warnings">
            <strong>{{ $t('studentScan.warnings') }}</strong>
            <ul>
              <li v-for="(warning, index) in preview.warnings" :key="index">{{ warning }}</li>
            </ul>
          </div>
          <div v-if="preview.students.length" class="scan-review-tools">
            <input
              id="student-scan-search"
              v-model="searchQuery"
              class="scan-review-search"
              type="search"
              :aria-label="$t('studentScan.filters.search')"
              :placeholder="$t('studentScan.filters.search')"
              :disabled="busy"
            />
            <div
              class="scan-review-filters"
              role="group"
              :aria-label="$t('studentScan.filters.categoryLabel')"
            >
              <button
                type="button"
                :aria-pressed="selectedCategories.length === 0"
                :disabled="busy"
                @click="clearCategories"
              >
                {{ $t('studentScan.filters.all') }}
              </button>
              <button
                v-for="category in STUDENT_SCAN_CATEGORIES"
                :key="category"
                type="button"
                :aria-pressed="selectedCategories.includes(category)"
                :disabled="busy"
                @click="toggleCategory(category)"
              >
                {{ $t(`studentScan.filters.${category}`) }}
              </button>
            </div>
          </div>
          <div v-if="applicableStudents.length || hasReviewFilters" class="scan-list-controls">
            <label v-if="!hasReviewFilters" class="select-all">
              <input
                type="checkbox"
                :checked="allSelected"
                :indeterminate="selectedStudents.length > 0 && !allSelected"
                :disabled="busy"
                @change="toggleAll"
              />
              {{ $t('studentScan.selectAll') }}
            </label>
            <button
              v-else-if="visibleApplicableStudents.length"
              type="button"
              class="secondary-button scan-select-visible"
              :disabled="busy"
              @click="selectVisibleOnly"
            >
              {{ $t('studentScan.selectVisibleOnly') }}
            </button>
            <span v-if="applicableStudents.length" class="muted">
              {{ $t('studentScan.selected', { count: selectedStudents.length }) }}
            </span>
            <span v-if="hasReviewFilters" class="scan-filter-count muted" role="status">
              {{
                $t('studentScan.filters.visible', {
                  count: visibleRows.length,
                  total: preview.students.length,
                })
              }}
            </span>
          </div>
          <p v-if="!preview.students.length" class="empty-state">
            {{ $t('studentScan.noStudents') }}
          </p>
          <p v-else-if="!visibleRows.length" class="empty-state">
            {{ $t('studentScan.filters.noMatches') }}
          </p>
          <p v-if="visibleRows.some((row) => row.retainsValues)" class="scan-retained-hint muted">
            {{ $t('studentScan.keepsSaved') }}
          </p>

          <div class="scan-students">
            <article
              v-for="row in visibleRows"
              :key="row.studentId"
              class="scan-student"
              :class="{
                'cannot-apply': !row.canApply,
                'scan-student--with-preview': row.inlineReview,
              }"
            >
              <div class="scan-student-identity">
                <label class="student-selection">
                  <span class="student-name">
                    <strong>{{ row.name }}</strong>
                    <span class="student-id">#{{ row.studentId }}</span>
                  </span>
                  <span class="scan-student-portrait">
                    <img
                      :src="getStudentIconUrl(row.studentId)"
                      alt=""
                      class="scan-student-icon"
                      loading="lazy"
                    />
                    <span class="scan-student-checkbox">
                      <input
                        type="checkbox"
                        :checked="row.canApply && selectedIdSet.has(row.studentId)"
                        :disabled="!row.canApply || busy"
                        @change="toggleStudent(row.studentId, $event)"
                      />
                    </span>
                  </span>
                </label>
                <p class="observation">
                  {{ $t('studentScan.observedAt', { date: formatDate(row.observedAt) }) }}
                </p>
                <p v-if="!row.canApply" class="observation">{{ $t('studentScan.cannotApply') }}</p>
              </div>
              <div class="scan-student-comparison">
                <StudentScanReview
                  v-if="row.inlineReview"
                  class="scan-inline-review"
                  :review="row.inlineReview"
                  compact
                />
                <details
                  v-if="row.detailsReview"
                  class="scan-review"
                  :open="expandedStudents.has(row.studentId)"
                  @toggle="toggleDetails(row.studentId, $event)"
                >
                  <summary>
                    {{ $t('studentScan.fullDetails') }}
                    <span v-if="row.toReview" class="muted">
                      · {{ $t('studentScan.toReview', { count: row.toReview }) }}
                    </span>
                  </summary>
                  <StudentScanReview
                    v-if="expandedStudents.has(row.studentId)"
                    :review="row.detailsReview"
                  />
                </details>
                <p v-else-if="!row.inlineReview" class="muted">
                  {{ $t(row.refreshedAt ? 'studentScan.scanDateOnly' : 'studentScan.noChanges') }}
                </p>
                <ul v-if="row.warnings.length" class="row-warnings">
                  <li v-for="(warning, index) in row.warnings" :key="index">{{ warning }}</li>
                </ul>
              </div>
            </article>
          </div>
        </template>

        <template v-if="step === 'done' && result">
          <h3 ref="stepHeadingRef" tabindex="-1">{{ $t('studentScan.complete') }}</h3>
          <p role="status">
            {{ $t('studentScan.updatedCount', { count: result.updatedStudentIds.length }) }}
          </p>
          <p v-if="result.skippedStudentIds.length">
            {{ $t('studentScan.skippedCount', { count: result.skippedStudentIds.length }) }}
          </p>
        </template>
      </div>

      <footer class="scan-footer">
        <div
          v-if="step === 'review' && (selectedCategories.length || hiddenSelectedCount)"
          class="scan-apply-options"
        >
          <label v-if="selectedCategories.length" class="scan-scope-control">
            <input
              id="student-scan-scoped-apply"
              v-model="applySelectedFields"
              type="checkbox"
              :aria-describedby="fieldScopeActive ? 'student-scan-scope-categories' : undefined"
              :disabled="busy"
            />
            {{ $t('studentScan.applyOnlySelectedFields') }}
          </label>
          <p
            v-if="fieldScopeActive"
            id="student-scan-scope-categories"
            class="scan-scope-categories muted"
          >
            {{ scopeLabel }}
          </p>
          <p v-if="hiddenSelectedCount" class="scan-hidden-selection muted" role="status">
            {{ $t('studentScan.hiddenSelected', { count: hiddenSelectedCount }) }}
          </p>
        </div>
        <button type="button" class="secondary-button" :disabled="busy" @click="close">
          {{ $t('close') }}
        </button>
        <button
          v-if="step === 'review'"
          type="button"
          class="primary-button"
          :disabled="busy || !selectedStudents.length"
          @click="apply"
        >
          {{
            $t(
              busy
                ? 'studentScan.applying'
                : fieldScopeActive
                  ? 'studentScan.applyScopedSelected'
                  : 'studentScan.applySelected',
              { count: selectedStudents.length },
            )
          }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.scan-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1300;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.65);
}
.scan-modal {
  display: flex;
  flex-direction: column;
  width: min(100%, 780px);
  max-height: 90dvh;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 14px;
  background: var(--background-primary);
  color: var(--text-primary);
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.3);
}
.scan-header,
.scan-footer {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 22px;
  background: var(--background-secondary);
}
.scan-header {
  justify-content: space-between;
  border-bottom: 1px solid var(--border-color);
}
.scan-header h2 {
  margin: 0;
  font-size: 1.2rem;
}
.scan-body {
  padding: 20px 22px;
  overflow-y: auto;
  min-height: 0;
}
.scan-body h3 {
  margin: 24px 0 8px;
  font-size: 1.08rem;
}
.scan-description {
  margin-top: 0;
  color: var(--text-secondary);
  line-height: 1.6;
}
.scan-footer {
  justify-content: flex-end;
  flex-wrap: wrap;
  border-top: 1px solid var(--border-color);
}
button {
  font: inherit;
  cursor: pointer;
}
button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
button:focus-visible,
input:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 3px;
}
.icon-button {
  width: 32px;
  height: 32px;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font-size: 1.6rem;
  line-height: 1;
}
.primary-button,
.secondary-button {
  min-height: 40px;
  padding: 8px 16px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
}
.primary-button {
  background: var(--accent-color);
  border-color: var(--accent-color);
  color: #fff;
}
.secondary-button {
  background: var(--background-primary);
  color: var(--text-primary);
}
.scan-dropzone {
  display: grid;
  justify-items: start;
  gap: 10px;
  padding: 16px;
  border: 1px dashed var(--border-color);
  border-radius: 10px;
  background: var(--background-secondary);
}
.scan-dropzone--compact {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border-style: solid;
}
.scan-replace-file {
  flex: none;
  min-height: 32px;
  padding: 4px 10px;
  font-size: 0.85rem;
}
.scan-dropzone--active {
  border-color: var(--accent-color);
  background: color-mix(in srgb, var(--accent-color) 12%, var(--background-secondary));
}
.scan-drop-hint {
  margin: 0;
  font-weight: 600;
}
.scan-file {
  display: block;
  width: 100%;
  max-width: 100%;
  font: inherit;
  color: var(--text-primary);
}
.scan-file::file-selector-button {
  margin-right: 12px;
  padding: 8px 12px;
  border-radius: 6px;
  border: 1px solid var(--border-color);
  color: var(--text-primary);
  background: var(--background-secondary);
  cursor: pointer;
}
.scan-review-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
  margin: 14px 0 8px;
}
.scan-review-heading h3 {
  margin: 0;
}
.scan-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin: 0;
  padding: 0;
  list-style: none;
  color: var(--text-secondary);
  font-size: 0.8rem;
}
.scan-counts li {
  white-space: nowrap;
}
.scan-counts li + li::before {
  content: '·';
  margin-inline-end: 8px;
}
.file-name {
  overflow-wrap: anywhere;
  font-size: 0.85rem;
  color: var(--text-secondary);
}
.scan-error,
.scan-warnings {
  padding: 12px;
  border-radius: 8px;
  margin: 12px 0;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.scan-error {
  color: var(--text-primary);
  border: 1px solid #d85858;
  background: color-mix(in srgb, #d85858 12%, var(--background-primary));
}
.scan-warnings {
  background: var(--background-secondary);
  border: 1px solid var(--border-color);
}
.scan-warnings ul,
.row-warnings {
  margin: 6px 0 0;
  padding-left: 20px;
}
.scan-review-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  margin: 0 0 8px;
}
.scan-review-search {
  flex: 1 1 176px;
  min-width: 0;
  min-height: 32px;
  padding: 4px 9px;
  border: 1px solid var(--input-border);
  border-radius: 8px;
  background: var(--background-secondary);
  color: var(--text-primary);
  font-size: 0.85rem;
}
.scan-review-search::placeholder {
  color: var(--text-secondary);
}
.scan-review-filters,
.scan-list-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.scan-review-filters button {
  min-height: 32px;
  padding: 3px 9px;
  border: 1px solid var(--input-border);
  border-radius: 999px;
  background: var(--background-secondary);
  color: var(--text-secondary);
  font-size: 0.85rem;
}
.scan-review-filters button[aria-pressed='true'] {
  border-color: var(--accent-color);
  background: color-mix(in srgb, var(--accent-color) 14%, var(--background-secondary));
  color: var(--text-primary);
  font-weight: 600;
}
.scan-list-controls {
  gap: 8px 10px;
  margin: 0 0 12px;
}
.scan-filter-count {
  margin-inline-start: auto;
}
.scan-select-visible {
  min-height: 32px;
  padding: 4px 10px;
  font-size: 0.85rem;
}
.select-all {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
}
input[type='checkbox'] {
  width: 17px;
  height: 17px;
  flex-shrink: 0;
  accent-color: var(--accent-color);
}
.scan-apply-options {
  display: grid;
  flex: 1 1 180px;
  gap: 4px;
  min-width: 0;
  margin-inline-end: auto;
}
.scan-scope-control {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.85rem;
  cursor: pointer;
}
.scan-scope-categories,
.scan-hidden-selection {
  margin: 0;
}
.scan-students {
  display: grid;
  gap: 10px;
}
.scan-student {
  display: grid;
  gap: 5px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--background-secondary);
}
.scan-student-identity,
.scan-student-comparison,
.student-name {
  min-width: 0;
}
.scan-student-comparison {
  display: grid;
  align-content: start;
  gap: 5px;
}
.student-selection {
  display: grid;
  justify-items: start;
  gap: 8px;
  cursor: pointer;
}
.student-name {
  display: grid;
  gap: 3px;
  font-size: 1.08rem;
  line-height: 1.2;
  overflow-wrap: anywhere;
}
.scan-student-portrait {
  position: relative;
  width: 120px;
  height: 120px;
}
.scan-student-icon {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 8px;
  object-fit: contain;
}
.scan-student-checkbox {
  position: absolute;
  inset-block-start: 6px;
  inset-inline-start: 6px;
  display: grid;
  padding: 4px;
  border-radius: 5px;
  background: rgb(0 0 0 / 70%);
}
.scan-student-checkbox > input {
  margin: 0;
  cursor: inherit;
}
.student-id {
  color: var(--text-secondary);
  font-size: 0.8rem;
  font-weight: 400;
  white-space: nowrap;
}
.observation,
.muted {
  color: var(--text-secondary);
  font-size: 0.85rem;
}
.observation {
  margin: 4px 0 0;
  font-size: 0.8rem;
  line-height: 1.25;
}
.scan-student-comparison > .scan-inline-review {
  margin: 0;
}
.cannot-apply {
  border-style: dashed;
}
summary {
  cursor: pointer;
  font-size: 0.9rem;
  padding: 4px 0;
}
.scan-retained-hint {
  margin: 0 0 10px;
}
.row-warnings {
  color: var(--text-secondary);
  font-size: 0.85rem;
  line-height: 1.5;
  margin-block: 0;
}
.empty-state {
  padding: 24px 0;
  color: var(--text-secondary);
  text-align: center;
}
@media (min-width: 740px) {
  .scan-student--with-preview {
    grid-template-columns: 34% minmax(0, 1fr);
    column-gap: 16px;
  }
  .scan-student--with-preview > .scan-student-identity {
    padding-inline-end: 12px;
    border-inline-end: 1px solid var(--border-color);
  }
  .scan-student--with-preview > .scan-student-comparison {
    --scan-detail-tile-width: 205px;
  }
}
@media (max-width: 600px) {
  .scan-backdrop {
    padding: 10px;
  }
  .scan-modal {
    max-height: 95dvh;
  }
  .scan-header,
  .scan-footer {
    padding: 14px;
  }
  .scan-body {
    padding: 16px 14px;
  }
  .scan-student {
    padding: 10px;
  }
}
</style>
