<script setup lang="ts">
import { computed, watch, onUnmounted } from "vue";
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router";
import { useMagicKeys, useMediaQuery } from "@vueuse/core";
import { useConfirmDanger } from "@/composables";
import { storeToRefs } from "pinia";
import { useBuilderStore } from "@/stores";
import { createLeaveGuard } from "@/composables/leaveGuard";
import { BuilderEditor } from "./components/BuilderEditor";
import { PreviewLayout } from "./layouts/PreviewLayout";
import { provideBuilderPage, useBuilderPage } from "./useBuilderPage";

const route = useRoute();
const router = useRouter();
const confirm = useConfirmDanger();
const instanceId = computed(() => route.params.id as string);

const builderStore = useBuilderStore();
const { showPreview } = storeToRefs(builderStore);

const builderPage = useBuilderPage(instanceId);
provideBuilderPage(builderPage);
const { instance, isLoading, handleSave } = builderPage;

const isLargeScreen = useMediaQuery("(min-width: 1024px)");

const keys = useMagicKeys({
  passive: false,
  onEventFired: (e) => {
    if (
      e.type !== "keydown" ||
      (!e.metaKey && !e.ctrlKey) ||
      e.altKey ||
      e.shiftKey ||
      e.key.toLowerCase() !== "s"
    ) {
      return;
    }

    e.preventDefault();
  },
});
const cmdS = keys["Meta+s"];
const ctrlS = keys["Control+s"];

watch([cmdS, ctrlS], ([meta, ctrl]) => {
  if ((meta || ctrl) && builderStore.isDirty) {
    handleSave();
  }
});

onUnmounted(() => {
  builderStore.reset();
});

const leaveGuard = createLeaveGuard({
  isDirty: () => builderStore.isDirty,
  markClean: () => {
    builderStore.isDirty = false;
  },
  confirmLeave: (accept) => {
    confirm.require({
      message: "You have unsaved changes. Are you sure you want to leave?",
      header: "Unsaved Changes",
      icon: "pi pi-exclamation-triangle",
      rejectProps: {
        label: "Cancel",
        severity: "secondary",
        outlined: true,
      },
      acceptProps: {
        label: "Leave",
        severity: "danger",
      },
      accept,
    });
  },
  navigate: (target) => {
    router.push(target);
  },
});

onBeforeRouteLeave((to, _from, next) => {
  leaveGuard(to, next);
});
</script>

<template>
  <div class="h-full overflow-hidden p-2 pt-0">
    <div
      v-if="isLoading"
      class="w-full h-full flex items-center justify-center"
    >
      <i class="pi pi-spinner pi-spin text-4xl text-surface-400" />
    </div>

    <template v-else-if="instance">
      <PreviewLayout v-if="isLargeScreen && showPreview" />
      <BuilderEditor
        v-else
        :show-preview-toggle="isLargeScreen"
        :class="{
          'border border-surface-200 dark:border-surface-700': !isLargeScreen,
        }"
      />
    </template>
  </div>
</template>
