<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRefs } from "vue";
import { onSettledInView } from "./onSettledInView";

// With a max height, lines past this always overflow it, so they can be left
// out without changing the preview's size.
const LINE_LIMIT = 100;
const LINE_BREAK = /\r\n?|\n/;

const props = defineProps<{ text: string; maxHeight?: string }>();
const emit = defineEmits<{ upgrade: [focus: boolean] }>();
const { text, maxHeight } = toRefs(props);

const lines = computed(() =>
  text.value.split(
    LINE_BREAK,
    maxHeight.value === undefined ? undefined : LINE_LIMIT,
  ),
);
const lineCount = computed(() => {
  let count = 1;
  for (let index = 0; index < text.value.length; index++) {
    const char = text.value[index];
    if (char === "\n" || (char === "\r" && text.value[index + 1] !== "\n")) {
      count++;
    }
  }
  return count;
});

const root = ref<HTMLElement>();
const hasSelectionInside = (element: HTMLElement) => {
  const selection = document.getSelection();
  return (
    selection !== null &&
    !selection.isCollapsed &&
    selection.containsNode(element, true)
  );
};

let stopObserving: (() => void) | undefined;
onMounted(() => {
  const element = root.value;
  if (element === undefined) {
    return;
  }
  stopObserving = onSettledInView(element, () => {
    if (!hasSelectionInside(element)) {
      emit("upgrade", false);
    }
  });
});
onBeforeUnmount(() => stopObserving?.());

const handlePointerEnter = (event: PointerEvent) => {
  if (event.pointerType === "mouse") {
    emit("upgrade", false);
  }
};
</script>

<template>
  <!-- Mirrors the read-only editor's gutters, padding and wrapping so the row keeps its height when the editor replaces it. -->
  <div
    ref="root"
    class="http-editor-preview"
    :style="{ maxHeight, '--digits': String(lineCount).length }"
    tabindex="0"
    @pointerenter="handlePointerEnter"
    @focus="emit('upgrade', true)"
  >
    <div
      v-for="(line, index) in lines"
      :key="index"
      class="http-editor-preview-line"
    >
      <span class="http-editor-preview-text"
        >{{ line }}<br v-if="line === ''"
      /></span>
    </div>
  </div>
</template>

<style>
.http-editor-preview {
  --fold-width: calc(1ch + 2px);
  --gutter-border: 1px;
  --gutter-width: calc(
    max(20px, var(--digits) * 1ch + 8px) + var(--fold-width) +
      var(--gutter-border)
  );
  --text: #1e293b;
  --background: #ffffff;
  --gutter-text: #64748b;
  --gutter-background: #f8fafc;
  --gutter-border-color: #e2e8f0;
  --active-line: #f8fafc;
  --active-gutter: transparent;
  min-height: 50px;
  overflow: auto;
  padding: 4px 0;
  outline: none;
  font-family: "Menlo", "Monaco", "Courier New", monospace;
  line-height: 1.4;
  tab-size: 2;
  color: var(--text);
  background: linear-gradient(
    to right,
    var(--gutter-background) calc(var(--gutter-width) - var(--gutter-border)),
    var(--gutter-border-color) 0 var(--gutter-width),
    var(--background) 0
  );
}

.darkmode .http-editor-preview {
  --gutter-border: 0px;
  --text: #abb2bf;
  --background: #282c34;
  --gutter-text: #7d8799;
  --gutter-background: #282c34;
  --active-line: #6699ff0b;
  --active-gutter: #2c313a;
}

.http-editor-preview-line {
  display: flex;
  counter-increment: line;
}

.http-editor-preview-line::before {
  content: counter(line);
  flex: none;
  box-sizing: border-box;
  width: var(--gutter-width);
  padding: 0 calc(var(--fold-width) + var(--gutter-border) + 3px) 0 5px;
  text-align: right;
  white-space: nowrap;
  color: var(--gutter-text);
}

.http-editor-preview-line:first-child .http-editor-preview-text {
  background: var(--active-line);
}

.http-editor-preview-line:first-child::before {
  background: var(--active-gutter);
}

.http-editor-preview-text {
  flex: 1;
  min-width: 0;
  padding: 0 2px 0 6px;
  white-space: break-spaces;
  word-break: break-word;
  overflow-wrap: anywhere;
}
</style>
