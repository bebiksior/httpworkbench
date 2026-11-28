<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import { useAiSettings } from "@/utils/ai";
import SetupRequired from "./SetupRequired.vue";

const Chat = defineAsyncComponent(() => import("./Chat.vue"));

const { isEnabled, hasConfiguredProvider } = useAiSettings();
const isAvailable = computed(
  () => isEnabled.value && hasConfiguredProvider.value,
);
</script>

<template>
  <div class="flex flex-col h-full w-full bg-surface-50 dark:bg-surface-900">
    <Chat v-if="isAvailable" />
    <SetupRequired v-else />
  </div>
</template>
