<script setup lang="ts">
import type { StudentScanUpgrade } from '@/lib/utils/studentAvailabilityUtils';

defineProps<{ upgrade: StudentScanUpgrade }>();
</script>

<template>
  <svg aria-hidden="true" viewBox="0 0 16 16">
    <path
      v-if="upgrade === 'unlockMystic' || upgrade === 'weaponUpgrade'"
      fill="currentColor"
      d="M8 2c.7 3.6 2.4 5.3 6 6-3.6.7-5.3 2.4-6 6-.7-3.6-2.4-5.3-6-6 3.6-.7 5.3-2.4 6-6Z"
    />
    <path
      v-else
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      d="M10 13V3L4 9.5h8"
    />
  </svg>
</template>
