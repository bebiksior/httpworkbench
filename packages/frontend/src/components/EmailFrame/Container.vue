<script lang="ts">
import type { SanitizedEmail } from "./sanitizeEmail";

const FIT_MAX_HEIGHT_PX = 600;
const measuredHeights = new WeakMap<SanitizedEmail, number>();
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, toRefs } from "vue";
import { emailDocument } from "./emailDocument";

const props = defineProps<{
  email: SanitizedEmail;
  allowRemote: boolean;
  fitContent?: boolean;
}>();
const { email, allowRemote, fitContent } = toRefs(props);

const srcdoc = computed(() => emailDocument(email.value, allowRemote.value));

// Measuring needs same-origin access; scripts stay blocked by the sandbox and CSP.
const sandbox = computed(() =>
  fitContent.value === true
    ? "allow-popups allow-popups-to-escape-sandbox allow-same-origin"
    : "allow-popups allow-popups-to-escape-sandbox",
);

// Virtualized rows remount often; reuse the last measured height to avoid a jump.
const height = ref<number | undefined>(measuredHeights.get(email.value));
let observer: ResizeObserver | undefined;

const measure = (frame: HTMLIFrameElement) => {
  const root = frame.contentDocument?.documentElement;
  if (root === undefined || root === null) {
    return;
  }
  height.value = Math.min(root.scrollHeight, FIT_MAX_HEIGHT_PX);
  measuredHeights.set(email.value, height.value);
};

const onLoad = (event: Event) => {
  if (fitContent.value !== true) {
    return;
  }
  const frame = event.target as HTMLIFrameElement;
  observer?.disconnect();
  measure(frame);
  const body = frame.contentDocument?.body;
  if (body !== undefined && body !== null) {
    observer = new ResizeObserver(() => measure(frame));
    observer.observe(body);
  }
};

onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <iframe
    :srcdoc="srcdoc"
    :sandbox="sandbox"
    referrerpolicy="no-referrer"
    title="Message content"
    class="block w-full border-0 bg-white"
    :class="fitContent ? '' : 'h-full'"
    :style="fitContent ? { height: `${height ?? 120}px` } : undefined"
    @load="onLoad"
  />
</template>
