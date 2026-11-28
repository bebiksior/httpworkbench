<script setup lang="ts">
import Button from "primevue/button";
import Tag from "primevue/tag";
import { GUEST_OWNER_ID, type Instance } from "shared";
import { computed, toRefs, useTemplateRef } from "vue";
import { useLabelEditor } from "./useLabelEditor";

const props = defineProps<{
  instance: Instance;
  canManageInstance: boolean;
}>();
const emit = defineEmits<{
  hidePanel: [];
}>();

const { instance, canManageInstance } = toRefs(props);

const {
  isEditingLabel,
  editLabel,
  startEditingLabel,
  saveLabel,
  handleLabelKeydown,
} = useLabelEditor(
  instance,
  canManageInstance,
  useTemplateRef<HTMLInputElement>("labelInput"),
);

const displayName = computed(() => {
  const label = instance.value.label;
  if (label !== undefined && label !== "") {
    return label;
  }
  return `Instance ${instance.value.id}`;
});
const isLocked = computed(() => instance.value.locked);
const isPublic = computed(() => instance.value.public);
const showVisibility = computed(
  () => instance.value.ownerId !== GUEST_OWNER_ID,
);

const formattedDate = computed(() => {
  return new Date(instance.value.createdAt).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
});
</script>

<template>
  <div>
    <div class="flex items-start justify-between gap-3">
      <div class="flex items-center gap-2 min-w-0 flex-1">
        <template v-if="isEditingLabel">
          <input
            ref="labelInput"
            v-model="editLabel"
            type="text"
            maxlength="100"
            placeholder="Instance name..."
            aria-label="Instance name"
            class="min-w-0 w-full text-2xl font-bold text-surface-900 dark:text-surface-0 bg-surface-100 dark:bg-surface-800 border border-surface-300 dark:border-surface-600 rounded px-2 py-0.5 focus:outline-none focus:border-primary"
            @keydown="handleLabelKeydown"
            @blur="saveLabel"
          />
        </template>
        <template v-else>
          <h2
            class="truncate text-xl font-bold text-surface-900 dark:text-surface-0 sm:text-2xl"
          >
            {{ displayName }}
          </h2>
          <i
            v-if="isLocked"
            class="pi pi-lock text-surface-600 dark:text-surface-400 shrink-0"
          />
          <Tag
            v-if="showVisibility && isPublic"
            value="Public"
            severity="success"
            rounded
          />
          <Button
            v-if="canManageInstance"
            icon="pi pi-pencil"
            severity="secondary"
            text
            size="small"
            class="shrink-0 p-1!"
            aria-label="Edit instance name"
            @click="startEditingLabel"
          />
        </template>
      </div>

      <Button
        severity="secondary"
        text
        rounded
        size="small"
        class="shrink-0"
        aria-label="Hide details panel"
        title="Hide details"
        @click="emit('hidePanel')"
      >
        <svg
          class="h-4 w-4"
          viewBox="0 0 20 20"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <rect
            x="2.25"
            y="3.25"
            width="15.5"
            height="13.5"
            rx="2"
            stroke="currentColor"
            stroke-width="1.5"
          />
          <path d="M7 3.25V16.75" stroke="currentColor" stroke-width="1.5" />
          <path
            d="M12.75 10H9.75"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
          />
          <path
            d="M11.25 8.5L9.75 10L11.25 11.5"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </Button>
    </div>
    <span class="text-sm text-surface-600 dark:text-surface-400">
      {{ formattedDate }}
    </span>
  </div>
</template>
