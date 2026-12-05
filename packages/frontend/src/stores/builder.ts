import { defineStore } from "pinia";
import { ref } from "vue";
import {
  extractHttpBody,
  formatStaticHttpResponse,
} from "@/utils/httpResponse";

export const DEFAULT_TEMPLATE = `<h1>Hello World</h1>`;

export const formatResponse = (body: string) => {
  return formatStaticHttpResponse({
    body,
    contentType: "text/html",
  });
};

export const useBuilderStore = defineStore("builder", () => {
  const showPreview = ref(false);
  const previewKey = ref(0);
  const isDirty = ref(false);
  const editorContent = ref(DEFAULT_TEMPLATE);

  const refreshPreview = () => {
    previewKey.value += 1;
  };

  const setEditorContent = (value: string) => {
    if (editorContent.value === value) {
      return;
    }
    editorContent.value = value;
    isDirty.value = true;
  };

  const hydrateEditor = (raw: string) => {
    const body = extractHttpBody(raw);
    editorContent.value = body.trim() === "" ? DEFAULT_TEMPLATE : body;
    isDirty.value = false;
  };

  const reset = () => {
    showPreview.value = false;
    previewKey.value = 0;
    editorContent.value = DEFAULT_TEMPLATE;
    isDirty.value = false;
  };

  return {
    showPreview,
    previewKey,
    isDirty,
    editorContent,
    refreshPreview,
    setEditorContent,
    hydrateEditor,
    reset,
  };
});
