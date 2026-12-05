<script lang="ts">
import type { SanitizedEmail } from "./sanitizeEmail";

const measuredHeights = new WeakMap<SanitizedEmail, number>();
</script>

<script setup lang="ts">
import { useResizeObserver } from "@vueuse/core";
import { computed, ref, toRefs, watch } from "vue";
import { emailDocument } from "./emailDocument";
import {
  FIT_MAX_HEIGHT_PX,
  frameSandbox,
  measureContentHeight,
} from "./frameLayout";

const props = defineProps<{
  email: SanitizedEmail;
  allowRemote: boolean;
  fitContent?: boolean;
}>();
const { email, allowRemote, fitContent } = toRefs(props);

const srcdoc = computed(() => emailDocument(email.value, allowRemote.value));

// Measuring needs same-origin access, which must never come with remote loads:
// those would then be credentialed requests to this app.
const sandbox = computed(() =>
  frameSandbox({
    fitContent: fitContent.value === true,
    allowRemote: allowRemote.value,
  }),
);
const canMeasure = computed(
  () => fitContent.value === true && !allowRemote.value,
);

const height = ref<number | undefined>(measuredHeights.get(email.value));
watch(email, (next) => {
  height.value = measuredHeights.get(next);
});

const frameStyle = computed(() => {
  if (fitContent.value !== true) {
    return undefined;
  }
  return {
    height: `${allowRemote.value ? FIT_MAX_HEIGHT_PX : (height.value ?? 120)}px`,
  };
});

const measuredBody = ref<HTMLElement>();
let measuredFrame: HTMLIFrameElement | undefined;

const measure = () => {
  if (measuredFrame === undefined) {
    return;
  }
  const measured = measureContentHeight(measuredFrame);
  if (measured !== undefined) {
    height.value = measured;
    measuredHeights.set(email.value, measured);
  }
};

useResizeObserver(measuredBody, measure);

const onLoad = (event: Event) => {
  const frame = event.target;
  if (!canMeasure.value || !(frame instanceof HTMLIFrameElement)) {
    measuredFrame = undefined;
    measuredBody.value = undefined;
    return;
  }
  measuredFrame = frame;
  measuredBody.value = frame.contentDocument?.body ?? undefined;
  measure();
};
</script>

<template>
  <iframe
    :key="sandbox"
    :srcdoc="srcdoc"
    :sandbox="sandbox"
    referrerpolicy="no-referrer"
    title="Message content"
    class="block w-full border-0 bg-white"
    :class="fitContent ? '' : 'h-full'"
    :style="frameStyle"
    @load="onLoad"
  />
</template>
