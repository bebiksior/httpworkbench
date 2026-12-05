import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test } from "vitest";
import { DEFAULT_TEMPLATE, useBuilderStore } from "./builder";

beforeEach(() => {
  setActivePinia(createPinia());
});

describe("useBuilderStore", () => {
  test("marks edits dirty and keeps hydrated content clean", () => {
    const builder = useBuilderStore();

    builder.setEditorContent("<h1>edited</h1>");
    expect(builder.isDirty).toBe(true);

    builder.hydrateEditor("HTTP/1.1 200 OK\r\n\r\n<h1>saved</h1>");
    expect(builder.isDirty).toBe(false);
    expect(builder.editorContent).toBe("<h1>saved</h1>");
    builder.setEditorContent("<h1>saved</h1>");
    expect(builder.isDirty).toBe(false);
  });

  test("stays dirty for edits made after a save", () => {
    const builder = useBuilderStore();

    builder.setEditorContent("<h1>first</h1>");

    builder.isDirty = false;

    builder.setEditorContent("<h1>second</h1>");
    expect(builder.isDirty).toBe(true);
  });

  test("resets to a clean default state", () => {
    const builder = useBuilderStore();

    builder.showPreview = true;
    builder.setEditorContent("<h1>edited</h1>");

    builder.reset();

    expect(builder.isDirty).toBe(false);
    expect(builder.showPreview).toBe(false);
    expect(builder.editorContent).toBe(DEFAULT_TEMPLATE);
  });
});
