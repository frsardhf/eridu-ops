<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { $t } from '@/locales';

const props = defineProps<{
  exportBackup: () => Promise<void>;
  clearData: (scope: { studentPlanner: boolean; inventory: boolean }) => Promise<void>;
}>();
const emit = defineEmits<{ close: []; cleared: [] }>();

const dialogRef = ref<HTMLElement | null>(null);
const headingRef = ref<HTMLElement | null>(null);
const studentPlanner = ref(false);
const inventory = ref(false);
const confirming = ref(false);
const busy = ref<'export' | 'clear' | null>(null);
const error = ref('');
const backupExported = ref(false);
const completed = ref(false);
const hasSelection = computed(() => studentPlanner.value || inventory.value);
const disabled = computed(() => busy.value !== null || completed.value);
let previousFocus: HTMLElement | null = null;

function close(): void {
  if (!busy.value) emit('close');
}

async function focusHeading(): Promise<void> {
  await nextTick();
  headingRef.value?.focus();
}

function review(): void {
  if (!hasSelection.value || disabled.value) return;
  error.value = '';
  confirming.value = true;
  void focusHeading();
}

function back(): void {
  if (disabled.value) return;
  confirming.value = false;
  error.value = '';
  void focusHeading();
}

async function requestBackup(): Promise<void> {
  if (disabled.value) return;
  busy.value = 'export';
  error.value = '';
  backupExported.value = false;
  try {
    await props.exportBackup();
    backupExported.value = true;
  } catch {
    error.value = $t('clearLocalData.exportFailed');
  } finally {
    busy.value = null;
  }
}

async function clearSelected(): Promise<void> {
  if (!confirming.value || !hasSelection.value || disabled.value) return;
  busy.value = 'clear';
  error.value = '';
  try {
    await props.clearData({ studentPlanner: studentPlanner.value, inventory: inventory.value });
    completed.value = true;
    emit('cleared');
  } catch {
    error.value = $t('clearLocalData.clearFailed');
  } finally {
    busy.value = null;
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (busy.value) return;
    if (confirming.value && !completed.value) back();
    else close();
    return;
  }
  if (event.key !== 'Tab') return;
  const elements = Array.from(
    dialogRef.value?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), [tabindex="0"]',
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
  void focusHeading();
});
onUnmounted(() => previousFocus?.focus());
</script>

<template>
  <div class="clear-data-backdrop" @click.self="close">
    <section
      ref="dialogRef"
      class="clear-data-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clear-local-data-title"
      aria-describedby="clear-local-data-description"
      :aria-busy="busy !== null"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <header class="clear-data-header">
        <h2 id="clear-local-data-title" ref="headingRef" tabindex="-1">
          {{ $t(confirming ? 'clearLocalData.confirmTitle' : 'clearLocalData.title') }}
        </h2>
        <button
          class="clear-data-close"
          type="button"
          :aria-label="$t('close')"
          :disabled="busy !== null"
          @click="close"
        >
          ×
        </button>
      </header>

      <div class="clear-data-body">
        <p id="clear-local-data-description">
          {{ $t(confirming ? 'clearLocalData.confirmDescription' : 'clearLocalData.description') }}
        </p>
        <div v-if="error" class="clear-data-error" role="alert">{{ error }}</div>
        <p v-if="completed" class="clear-data-status" role="status">
          {{ $t('clearLocalData.cleared') }}
        </p>

        <fieldset v-if="!confirming" class="clear-data-scopes" :disabled="disabled">
          <legend class="sr-only">{{ $t('clearLocalData.chooseScope') }}</legend>
          <label class="clear-data-option">
            <input id="clear-student-planner" v-model="studentPlanner" type="checkbox" />
            <span
              ><strong>{{ $t('clearLocalData.studentPlanner') }}</strong
              ><span class="scope-description">{{
                $t('clearLocalData.studentPlannerDescription')
              }}</span></span
            >
          </label>
          <label class="clear-data-option">
            <input id="clear-inventory" v-model="inventory" type="checkbox" />
            <span
              ><strong>{{ $t('clearLocalData.inventory') }}</strong
              ><span class="scope-description">{{
                $t('clearLocalData.inventoryDescription')
              }}</span></span
            >
          </label>
        </fieldset>

        <ul v-else class="clear-data-summary">
          <li v-if="studentPlanner">
            <strong>{{ $t('clearLocalData.studentPlanner') }}</strong>
            <p>{{ $t('clearLocalData.studentPlannerDescription') }}</p>
          </li>
          <li v-if="inventory">
            <strong>{{ $t('clearLocalData.inventory') }}</strong>
            <p>{{ $t('clearLocalData.inventoryDescription') }}</p>
          </li>
        </ul>

        <div class="clear-data-warning">
          <strong>{{ $t('clearLocalData.irreversible') }}</strong>
          <p v-if="studentPlanner">{{ $t('clearLocalData.historyWarning') }}</p>
        </div>
        <div class="clear-data-backup">
          <p>{{ $t('clearLocalData.backupHint') }}</p>
          <button
            class="secondary-button export-backup-button"
            type="button"
            :disabled="disabled"
            @click="requestBackup"
          >
            {{ $t(busy === 'export' ? 'clearLocalData.exporting' : 'clearLocalData.exportBackup') }}
          </button>
          <p v-if="backupExported" role="status">{{ $t('clearLocalData.exported') }}</p>
        </div>
      </div>

      <footer class="clear-data-footer">
        <template v-if="confirming">
          <button
            class="secondary-button back-button"
            type="button"
            :disabled="disabled"
            @click="back"
          >
            {{ $t('clearLocalData.back') }}
          </button>
          <button
            class="danger-button clear-selected-button"
            type="button"
            :disabled="disabled || !hasSelection"
            @click="clearSelected"
          >
            {{ $t(busy === 'clear' ? 'clearLocalData.clearing' : 'clearLocalData.clearSelected') }}
          </button>
        </template>
        <template v-else>
          <button
            class="secondary-button cancel-button"
            type="button"
            :disabled="busy !== null"
            @click="close"
          >
            {{ $t('cancel') }}
          </button>
          <button
            class="danger-button review-clear-button"
            type="button"
            :disabled="disabled || !hasSelection"
            @click="review"
          >
            {{ $t('clearLocalData.review') }}
          </button>
        </template>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.clear-data-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.65);
}
.clear-data-modal {
  display: flex;
  flex-direction: column;
  width: min(100%, 620px);
  max-height: 90dvh;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 14px;
  background: var(--background-primary);
  color: var(--text-primary);
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.3);
}
.clear-data-header,
.clear-data-footer {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 22px;
  background: var(--background-secondary);
}
.clear-data-header {
  justify-content: space-between;
  border-bottom: 1px solid var(--border-color);
}
.clear-data-header h2 {
  margin: 0;
  font-size: 1.2rem;
}
.clear-data-header h2:focus {
  outline: none;
}
.clear-data-close {
  width: 32px;
  height: 32px;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font-size: 1.6rem;
  line-height: 1;
}
.clear-data-body {
  overflow-y: auto;
  min-height: 0;
  padding: 18px 22px;
  line-height: 1.5;
}
.clear-data-body > p:first-child {
  margin-top: 0;
}
.clear-data-footer {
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
input:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 3px;
}
.secondary-button,
.danger-button {
  min-height: 40px;
  padding: 8px 16px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
}
.secondary-button {
  background: var(--background-primary);
  color: var(--text-primary);
}
.danger-button {
  background: #bd3535;
  border-color: #bd3535;
  color: #fff;
}
.danger-button:hover:not(:disabled) {
  background: #a52d2d;
}
.clear-data-scopes {
  display: grid;
  gap: 12px;
  min-width: 0;
  margin: 18px 0;
  padding: 0;
  border: 0;
}
.clear-data-option {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--background-secondary);
  cursor: pointer;
}
.clear-data-option input {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  margin-top: 3px;
  accent-color: var(--accent-color);
}
.scope-description {
  display: block;
  margin-top: 5px;
  color: var(--text-secondary);
  font-size: 0.9rem;
}
.clear-data-warning,
.clear-data-error {
  margin: 16px 0;
  padding: 12px 14px;
  border: 1px solid #bd3535;
  border-radius: 8px;
  background: color-mix(in srgb, #bd3535 10%, var(--background-primary));
}
.clear-data-warning p {
  margin: 6px 0 0;
}
.clear-data-backup {
  margin-top: 20px;
  padding-top: 4px;
  border-top: 1px solid var(--border-color);
}
.clear-data-backup p,
.clear-data-status {
  font-size: 0.9rem;
}
.clear-data-summary {
  padding-left: 22px;
}
.clear-data-summary li {
  margin: 16px 0;
}
.clear-data-summary p {
  margin: 5px 0 0;
  color: var(--text-secondary);
  font-size: 0.9rem;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
@media (max-width: 600px) {
  .clear-data-backdrop {
    padding: 10px;
  }
  .clear-data-modal {
    max-height: 95dvh;
  }
  .clear-data-header,
  .clear-data-footer {
    padding: 14px;
  }
  .clear-data-body {
    padding: 16px 14px;
  }
}
</style>
