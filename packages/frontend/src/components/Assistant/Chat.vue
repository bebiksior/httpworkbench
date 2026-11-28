<script setup lang="ts">
import { computed, onUnmounted, watch } from "vue";
import { useRoute } from "vue-router";
import { useAgentsStore } from "@/stores/agents";
import { ChatContent } from "./ChatContent";
import { ChatInput } from "./ChatInput";

const route = useRoute();
const agentsStore = useAgentsStore();
const instanceId = computed(() => route.params.id as string);

watch(instanceId, (id) => agentsStore.setActiveInstance(id), {
  immediate: true,
});
onUnmounted(() => agentsStore.clearActiveInstance());
</script>

<template>
  <div class="flex-1 min-h-0 relative">
    <ChatContent class="absolute inset-0" />
  </div>
  <ChatInput />
</template>
