<script setup lang="ts">
import { ref } from 'vue';
import { $t } from '@/locales';
import { useDocumentListener } from '@/composables/dom/useDocumentListener';

const isExpanded = ref(false);
const railRef = ref<HTMLElement | null>(null);

const emit = defineEmits<{
  'open-bulk-modify': [];
  'open-student-scan': [];
  'open-deck-builder': [];
  'open-inventory': [];
  'open-bond-update': [];
  'open-equipment-farming': [];
  'open-plan-history': [];
}>();

function handleFocusOut(event: FocusEvent) {
  const nextTarget = event.relatedTarget as Node | null;
  if (!nextTarget || !railRef.value?.contains(nextTarget)) {
    isExpanded.value = false;
  }
}

function handleTriggerClick(event: MouseEvent) {
  const nextState = !isExpanded.value;
  isExpanded.value = nextState;

  if (!nextState) {
    const trigger = event.currentTarget as HTMLButtonElement | null;
    trigger?.blur();
  }
}

function handleDocumentPointerDown(event: PointerEvent) {
  const target = event.target as Node | null;
  if (target && railRef.value?.contains(target)) return;
  isExpanded.value = false;
}

function handleEscape(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    isExpanded.value = false;
  }
}

useDocumentListener('pointerdown', handleDocumentPointerDown);
useDocumentListener('keydown', handleEscape);
</script>

<template>
  <section
    ref="railRef"
    class="tools-rail"
    :class="{ expanded: isExpanded }"
    @focusout="handleFocusOut"
  >
    <button
      class="tools-rail-trigger"
      type="button"
      @click="handleTriggerClick"
      :aria-expanded="isExpanded"
      aria-controls="tools-rail-panel"
    >
      <span class="trigger-left">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path
            fill="currentColor"
            d="M3 6a1 1 0 0 1 1-1h12a1 1 0 1 1 0 2H4a1 1 0 0 1-1-1Zm0 6a1 1 0 0 1 1-1h8a1 1 0 1 1 0 2H4a1 1 0 0 1-1-1Zm0 6a1 1 0 0 1 1-1h10a1 1 0 1 1 0 2H4a1 1 0 0 1-1-1Zm15-11h3v3h-3V7Zm0 7h3v3h-3v-3Z"
          />
        </svg>
        <span class="trigger-title">{{ $t('tools') }}</span>
      </span>

      <span class="trigger-right">
        <span class="future-chip"></span>
        <span class="future-chip"></span>
        <span class="future-chip"></span>
        <svg
          class="trigger-chevron"
          :class="{ open: isExpanded }"
          viewBox="0 0 20 20"
          width="16"
          height="16"
          aria-hidden="true"
        >
          <path
            fill="currentColor"
            d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.18l3.71-3.95a.75.75 0 0 1 1.1 1.02l-4.25 4.52a.75.75 0 0 1-1.1 0L5.2 8.25a.75.75 0 0 1 .02-1.04Z"
          />
        </svg>
      </span>
    </button>

    <div id="tools-rail-panel" class="tools-rail-panel" v-show="isExpanded">
      <button
        class="tools-action-btn"
        style="--i: 0"
        type="button"
        @click="emit('open-bulk-modify')"
        :title="$t('bulkModify.title')"
        :aria-label="$t('bulkModify.title')"
      >
        <svg class="tools-action-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M9 10.5a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6Zm0 1.8c-2.7 0-4.9 2-4.9 4.4v.6h8.8"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <path
            d="M14.6 7.8a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Zm0 1.4c2 0 3.6 1.3 4 3.1"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <circle cx="18" cy="16.7" r="2.1" fill="none" stroke="currentColor" stroke-width="1.6" />
          <path
            d="M18 13.7v1M18 18.7v1M15 16.7h1M20 16.7h1M15.9 14.6l.7.7M19.4 18.1l.7.7M15.9 18.8l.7-.7M19.4 15.3l.7-.7"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
          />
        </svg>
      </button>

      <button
        class="tools-action-btn"
        style="--i: 1"
        type="button"
        @click="emit('open-student-scan')"
        :title="$t('studentScan.title')"
        :aria-label="$t('studentScan.title')"
      >
        <svg class="tools-action-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M12 18v-6m-3 3 3-3 3 3"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>

      <button
        class="tools-action-btn"
        style="--i: 2"
        type="button"
        @click="emit('open-inventory')"
        :title="$t('inventory')"
        :aria-label="$t('inventory')"
      >
        <svg class="tools-action-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="currentColor"
            d="M20 2H4c-1 0-2 .9-2 2v3.01c0 .72.43 1.34 1 1.69V20c0 1.1 1.1 2 2 2h14c.9 0 2-.9 2-2V8.7c.57-.35 1-.97 1-1.69V4c0-1.1-1-2-2-2zm-5 12H9v-2h6v2zm5-7H4V4h16v3z"
          />
        </svg>
      </button>

      <button
        class="tools-action-btn"
        style="--i: 3"
        type="button"
        @click="emit('open-bond-update')"
        :title="$t('bondUpdate.title')"
        :aria-label="$t('bondUpdate.title')"
      >
        <svg class="tools-action-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"
          />
        </svg>
      </button>

      <button
        class="tools-action-btn"
        style="--i: 4"
        type="button"
        @click="emit('open-equipment-farming')"
        :title="$t('equipmentFarming.title')"
        :aria-label="$t('equipmentFarming.title')"
      >
        <svg class="tools-action-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8" />
          <circle cx="12" cy="12" r="3.4" fill="none" stroke="currentColor" stroke-width="1.8" />
          <path
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"
          />
        </svg>
      </button>

      <button
        class="tools-action-btn"
        style="--i: 5"
        type="button"
        @click="emit('open-deck-builder')"
        title="Deck Builder"
        aria-label="Deck Builder"
      >
        <svg class="tools-action-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"
          />
          <circle cx="9" cy="7" r="4" fill="none" stroke="currentColor" stroke-width="1.8" />
          <path
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"
          />
        </svg>
      </button>

      <button
        class="tools-action-btn"
        style="--i: 6"
        type="button"
        @click="emit('open-plan-history')"
        :title="$t('planHistory.title')"
        :aria-label="$t('planHistory.title')"
      >
        <svg class="tools-action-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5M12 7v5l3 2"
          />
        </svg>
      </button>
    </div>
  </section>
</template>

<style scoped>
.tools-rail {
  position: fixed;
  left: 50%;
  bottom: 14px;
  transform: translate(-50%, calc(100% - 20px));
  width: min(30vw, 440px);
  min-width: 260px;
  z-index: 80;
  opacity: 1;
  transition: transform 0.2s ease;
}

.tools-rail:hover,
.tools-rail:focus-within,
.tools-rail.expanded {
  transform: translate(-50%, 0);
}

.tools-rail-trigger {
  width: 100%;
  min-height: 46px;
  padding: 0 14px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--accent-color) 36%, var(--border-color));
  background: color-mix(in srgb, var(--background-secondary) 90%, var(--background-primary) 10%);
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  backdrop-filter: blur(8px);
  box-shadow:
    0 18px 34px rgba(0, 0, 0, 0.14),
    0 8px 16px rgba(0, 0, 0, 0.14);
  transition:
    border-color 0.18s ease,
    background-color 0.18s ease,
    box-shadow 0.18s ease;
}

.tools-rail-trigger:hover {
  border-color: var(--accent-color);
  box-shadow:
    0 20px 38px rgba(0, 0, 0, 0.14),
    0 10px 18px rgba(0, 0, 0, 0.14);
}

.tools-rail-trigger:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 2px;
}

.expanded .tools-rail-trigger {
  border-bottom-left-radius: 8px;
  border-bottom-right-radius: 8px;
}

.trigger-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.trigger-title {
  font-size: 0.95rem;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.trigger-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.future-chip {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent-color) 48%, var(--background-secondary));
}

.trigger-chevron {
  transition: transform 0.2s ease;
}

.trigger-chevron.open {
  transform: rotate(180deg);
}

.tools-rail-panel {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 8px);
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--border-color) 75%, var(--text-primary) 25%);
  background: color-mix(in srgb, var(--background-secondary) 92%, var(--background-primary) 8%);
  backdrop-filter: blur(10px);
  box-shadow:
    0 14px 34px rgba(0, 0, 0, 0.2),
    0 2px 8px rgba(0, 0, 0, 0.12);
  padding: 8px;
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.tools-action-btn {
  min-height: 42px;
  min-width: 42px;
  width: 42px;
  padding: 0;
  border-radius: 10px;
  border: 1px solid var(--border-color);
  background: var(--background-primary);
  color: var(--text-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    border-color 0.18s ease,
    color 0.18s ease;
}

.tools-action-btn:hover {
  border-color: var(--accent-color);
  color: var(--accent-color);
}

.tools-action-btn:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 2px;
}

.tools-action-icon {
  width: 22px;
  height: 22px;
}

.tools-rail-panel .tools-action-btn {
  opacity: 0;
  transform: scale(0.96);
}

.tools-rail.expanded .tools-action-btn {
  opacity: 1;
  transform: scale(1);
  animation: tools-action-pop 0.26s ease both;
  animation-delay: calc(var(--i, 0) * 70ms);
}

@keyframes tools-action-pop {
  0% {
    opacity: 0;
    transform: scale(0.96);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .tools-rail.expanded .tools-action-btn {
    animation-duration: 1ms;
    animation-delay: 0ms;
  }
}

@media (max-width: 768px) {
  .tools-rail {
    width: min(76vw, 360px);
    min-width: 220px;
    bottom: 10px;
    transform: translate(-50%, calc(100% - 18px));
  }

  .tools-rail-trigger {
    min-height: 44px;
    border-radius: 10px;
  }

  .tools-action-btn {
    width: 100%;
    min-width: 0;
  }
}
</style>
