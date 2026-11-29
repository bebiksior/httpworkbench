<script setup lang="ts">
import { indentWithTab } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import {
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
} from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { computed, onBeforeUnmount, onMounted, ref, toRefs, watch } from "vue";
import { useThemeStore } from "@/stores/theme";
import { getEditorLanguageExtension, type EditorSyntax } from "./language";
import { httpEditorExtensions } from "./extensions";
import { disableGrammarlyExtension } from "./extensions/disableGrammarly";
import { readonlyEditorExtensions } from "./extensions/readonly";
import { createSaveKeymap } from "./extensions/saveKeymap";
import { oneLight } from "./extensions/lightTheme";
import { sizingTheme } from "./sizingTheme";
import TextPreview from "./TextPreview.vue";

const themeStore = useThemeStore();

const props = defineProps<{
  modelValue: string;
  readonly?: boolean;
  autoHeight?: boolean;
  maxHeight?: string;
  height?: string;
  isDirty?: boolean;
  syntax?: EditorSyntax;
  ariaLabel?: string;
  flush?: boolean;
  // Shows plain text until the editor is hovered, focused or settles in view,
  // so long lists of read-only editors scroll without mounting each one.
  deferred?: boolean;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
  (e: "save"): void;
}>();

const {
  modelValue,
  readonly,
  autoHeight,
  maxHeight,
  height,
  isDirty,
  syntax,
  ariaLabel,
  deferred,
} = toRefs(props);

const saveKeymap = createSaveKeymap({
  onSave: () => emit("save"),
  canSave: () => isDirty.value ?? true,
});

const extensions = computed(() => {
  const exts: Extension[] = [
    getEditorLanguageExtension(syntax.value),
    themeStore.mode === "dark" ? oneDark : oneLight,
    sizingTheme({
      autoHeight: autoHeight.value ?? false,
      maxHeight: maxHeight.value,
      height: height.value,
    }),
  ];
  if (ariaLabel.value !== undefined) {
    exts.push(
      EditorView.contentAttributes.of({ "aria-label": ariaLabel.value }),
    );
  }
  if (readonly.value) {
    exts.push(...readonlyEditorExtensions);
  } else {
    exts.push(...httpEditorExtensions, saveKeymap);
  }
  return exts;
});

const container = ref<HTMLElement>();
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
  container.value?.append(view.dom);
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

const clipSelection = (selection: EditorSelection, length: number) =>
  EditorSelection.create(
    selection.ranges.map((range) =>
      EditorSelection.range(
        Math.min(range.anchor, length),
        Math.min(range.head, length),
      ),
    ),
    selection.mainIndex,
  );

watch(modelValue, (value) => {
  if (view === undefined || value === view.state.doc.toString()) {
    return;
  }
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: value },
    selection: view.hasFocus
      ? clipSelection(view.state.selection, value.length)
      : undefined,
  });
});
</script>

<template>
  <div
    ref="container"
    class="http-editor overflow-hidden"
    :class="[
      { 'h-full': !autoHeight && height === undefined },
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
  </div>
</template>

<style>
.http-editor.h-full .cm-editor {
  height: 100%;
}
.http-editor .cm-scroller {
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
.http-editor .cm-content .cm-response-body-html.tok-attributeName,
.http-editor .cm-content .cm-response-body-html.tok-propertyName,
.http-editor .cm-content .cm-response-body-html.tok-labelName,
.http-editor .cm-content .cm-response-body-json.tok-propertyName {
  color: rgb(224, 108, 117);
}
.http-editor .cm-content .cm-response-body-html.tok-typeName,
.http-editor .cm-content .cm-response-body-html.tok-name {
  color: rgb(229, 192, 123);
}
.http-editor .cm-content .cm-response-body-html.tok-punctuation,
.http-editor .cm-content .cm-response-body-html.tok-angleBracket,
.http-editor .cm-content .cm-response-body-json.tok-punctuation {
  color: rgb(171, 178, 191);
}
.http-editor .cm-content .cm-response-body-html.tok-operator {
  color: rgb(86, 182, 194);
}
.http-editor .cm-content .cm-response-body-html.tok-comment {
  color: rgb(171, 178, 191);
}
.http-editor .cm-content .cm-response-body-json.tok-number,
.http-editor .cm-content .cm-response-body-json.tok-integer,
.http-editor .cm-content .cm-response-body-json.tok-float {
  color: rgb(229, 192, 123);
}
.http-editor .cm-content .cm-response-body-json.tok-bool,
.http-editor .cm-content .cm-response-body-json.tok-null,
.http-editor .cm-content .cm-response-body-json.tok-atom {
  color: rgb(86, 182, 194);
}
.dark .http-editor .cm-content .cm-response-body-html.tok-string,
.dark .http-editor .cm-content .cm-response-body-json.tok-string {
  color: rgb(152, 195, 121);
}
.dark .http-editor .cm-content .cm-response-body-html.tok-attributeName,
.dark .http-editor .cm-content .cm-response-body-html.tok-propertyName,
.dark .http-editor .cm-content .cm-response-body-html.tok-labelName,
.dark .http-editor .cm-content .cm-response-body-json.tok-propertyName {
  color: rgb(224, 108, 117);
}
.dark .http-editor .cm-content .cm-response-body-html.tok-typeName,
.dark .http-editor .cm-content .cm-response-body-html.tok-name {
  color: rgb(229, 192, 123);
}
.dark .http-editor .cm-content .cm-response-body-html.tok-punctuation,
.dark .http-editor .cm-content .cm-response-body-html.tok-angleBracket,
.dark .http-editor .cm-content .cm-response-body-json.tok-punctuation {
  color: rgb(171, 178, 191);
}
.dark .http-editor .cm-content .cm-response-body-html.tok-operator {
  color: rgb(86, 182, 194);
}
.dark .http-editor .cm-content .cm-response-body-html.tok-comment {
  color: rgb(171, 178, 191);
}
.dark .http-editor .cm-content .cm-response-body-json.tok-number,
.dark .http-editor .cm-content .cm-response-body-json.tok-integer,
.dark .http-editor .cm-content .cm-response-body-json.tok-float {
  color: rgb(229, 192, 123);
}
.dark .http-editor .cm-content .cm-response-body-json.tok-bool,
.dark .http-editor .cm-content .cm-response-body-json.tok-null,
.dark .http-editor .cm-content .cm-response-body-json.tok-atom {
  color: rgb(86, 182, 194);
}
</style>
