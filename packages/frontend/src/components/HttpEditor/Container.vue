<script setup lang="ts">
import { indentWithTab } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { computed, onBeforeUnmount, onMounted, ref, toRefs, watch } from "vue";
import { useThemeStore } from "@/stores/theme";
import { editorLanguages, type EditorSyntax } from "./language";
import { httpHintExtensions } from "./extensions/hints";
import { disableGrammarlyExtension } from "./extensions/disableGrammarly";
import { readonlyEditorExtensions } from "./extensions/readonly";
import { createSaveKeymap } from "./extensions/saveKeymap";
import { oneLight } from "./extensions/lightTheme";
import { replaceDocument } from "./replaceDocument";
import TextPreview from "./TextPreview.vue";

const themeStore = useThemeStore();

const props = defineProps<{
  modelValue: string;
  readonly?: boolean;
  autoHeight?: boolean;
  maxHeight?: string;
  isDirty?: boolean;
  syntax: EditorSyntax;
  ariaLabel?: string;
  flush?: boolean;
  deferred?: boolean;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
  (e: "save"): void;
}>();

const { modelValue, readonly, isDirty, syntax, ariaLabel, deferred } =
  toRefs(props);

const saveKeymap = createSaveKeymap({
  onSave: () => emit("save"),
  canSave: () => isDirty.value ?? true,
});

const extensions = computed(() => {
  const exts: Extension[] = [
    editorLanguages[syntax.value],
    themeStore.mode === "dark" ? oneDark : oneLight,
  ];
  if (ariaLabel.value !== undefined) {
    exts.push(
      EditorView.contentAttributes.of({ "aria-label": ariaLabel.value }),
    );
  }
  if (readonly.value) {
    exts.push(...readonlyEditorExtensions);
  } else {
    exts.push(...httpHintExtensions, saveKeymap);
  }
  return exts;
});

const editorHost = ref<HTMLElement>();
const configuration = new Compartment();
let view: EditorView | undefined;
const isEditorMounted = ref(false);

const mountEditor = (focus = false) => {
  if (view !== undefined) {
    return;
  }
  view = new EditorView({
    state: EditorState.create({
      doc: modelValue.value,
      extensions: [
        basicSetup,
        EditorView.lineWrapping,
        disableGrammarlyExtension,
        configuration.of(extensions.value),
        keymap.of([indentWithTab]),
        EditorState.tabSize.of(2),
        indentUnit.of("  "),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) {
            return;
          }
          const value = update.state.doc.toString();
          if (value !== modelValue.value) {
            emit("update:modelValue", value);
          }
        }),
      ],
    }),
  });
  // Attached only after construction: setting contenteditable on a connected
  // element makes Chrome restyle it synchronously.
  editorHost.value?.append(view.dom);
  isEditorMounted.value = true;
  if (focus) {
    view.contentDOM.focus();
  }
};

onMounted(() => {
  if (!deferred.value) {
    mountEditor();
  }
});

onBeforeUnmount(() => {
  view?.destroy();
  view = undefined;
});

watch(extensions, (value) => {
  view?.dispatch({ effects: configuration.reconfigure(value) });
});

watch(modelValue, (value) => {
  if (view === undefined) {
    return;
  }
  const replacement = replaceDocument(view.state, value, view.hasFocus);
  if (replacement !== undefined) {
    view.dispatch(replacement);
  }
});
</script>

<template>
  <div
    class="http-editor overflow-hidden"
    :style="{ '--editor-max-height': maxHeight }"
    :class="[
      { 'h-full': !autoHeight },
      flush
        ? ''
        : 'rounded-md border border-surface-200 transition-colors focus-within:border-surface-400 dark:border-surface-700 dark:focus-within:border-surface-500',
    ]"
  >
    <TextPreview
      v-if="deferred && !isEditorMounted"
      :text="modelValue"
      :max-height="maxHeight"
      @upgrade="mountEditor"
    />
    <div ref="editorHost" class="contents" />
  </div>
</template>

<style>
.http-editor .cm-editor {
  min-height: 50px;
  max-height: var(--editor-max-height, none);
}
.http-editor.h-full .cm-editor {
  height: 100%;
  min-height: 200px;
}
.http-editor .cm-scroller {
  overflow: auto;
  font-family: "Menlo", "Monaco", "Courier New", monospace;
}
.http-editor .cm-scroller::-webkit-scrollbar,
.http-editor-preview::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
.http-editor .cm-scroller::-webkit-scrollbar-thumb,
.http-editor-preview::-webkit-scrollbar-thumb {
  background-color: rgba(120, 120, 135, 0.45);
  border-radius: 9999px;
  border: 2px solid transparent;
  background-clip: padding-box;
}
.http-editor .cm-scroller::-webkit-scrollbar-thumb:hover,
.http-editor-preview::-webkit-scrollbar-thumb:hover {
  background-color: rgba(120, 120, 135, 0.7);
}
.http-editor .cm-scroller::-webkit-scrollbar-track,
.http-editor-preview::-webkit-scrollbar-track {
  background: transparent;
}
.cm-inline-hint {
  opacity: 0.4;
  pointer-events: none;
}
.http-editor .cm-content .cm-response-body-html.tok-string,
.http-editor .cm-content .cm-response-body-json.tok-string {
  color: rgb(152, 195, 121);
}
.http-editor .cm-content .cm-response-body-html.tok-propertyName,
.http-editor .cm-content .cm-response-body-html.tok-labelName,
.http-editor .cm-content .cm-response-body-json.tok-propertyName {
  color: rgb(224, 108, 117);
}
.http-editor .cm-content .cm-response-body-html.tok-typeName {
  color: rgb(229, 192, 123);
}
.http-editor .cm-content .cm-response-body-html.tok-punctuation,
.http-editor .cm-content .cm-response-body-json.tok-punctuation {
  color: rgb(171, 178, 191);
}
.http-editor .cm-content .cm-response-body-html.tok-operator {
  color: rgb(86, 182, 194);
}
.http-editor .cm-content .cm-response-body-html.tok-comment {
  color: rgb(171, 178, 191);
}
.http-editor .cm-content .cm-response-body-json.tok-number {
  color: rgb(229, 192, 123);
}
.http-editor .cm-content .cm-response-body-json.tok-bool,
.http-editor .cm-content .cm-response-body-json.tok-keyword {
  color: rgb(86, 182, 194);
}
</style>
