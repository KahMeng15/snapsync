<template>
  <span class="status-pill" :class="`status-${status}`">{{ text }}</span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

export type PillStatus = 'active' | 'upcoming' | 'completed' | 'inactive' | 'draft' | 'ended'

const props = withDefaults(defineProps<{
  status: PillStatus | string
  label?: string
}>(), {
  label: '',
})

const defaultLabels: Record<PillStatus, string> = {
  active: 'Active',
  upcoming: 'Upcoming',
  completed: 'Completed',
  inactive: 'Inactive',
  draft: 'Draft',
  ended: 'Ended',
}

const text = computed(() => props.label || defaultLabels[props.status as PillStatus] || props.status)
</script>

<style scoped>
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-pill);
  font-size: var(--text-xs);
  font-weight: 500;
  white-space: nowrap;
}

.status-active {
  background: color-mix(in srgb, var(--color-success) 15%, transparent);
  color: var(--color-success);
}

.status-upcoming {
  background: color-mix(in srgb, var(--color-info) 15%, transparent);
  color: var(--color-info);
}

.status-completed {
  background: color-mix(in srgb, var(--color-purple) 15%, transparent);
  color: var(--color-purple);
}

.status-inactive {
  background: color-mix(in srgb, var(--color-text-sub) 15%, transparent);
  color: var(--color-text-sub);
}

.status-draft {
  background: color-mix(in srgb, var(--color-warning) 15%, transparent);
  color: var(--color-warning);
}

.status-ended {
  background: color-mix(in srgb, var(--color-text-muted) 15%, transparent);
  color: var(--color-text-muted);
}
</style>
