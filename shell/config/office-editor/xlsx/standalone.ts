import { mount, unmount } from 'svelte';
import Standalone from './standalone.svelte';
import type { EditorHost } from '@xlsx/core/controller.svelte.ts';
import { blankWorkbook, SpreadsheetEditor } from '@xlsx/core/editor.svelte.ts';

export interface CreateEditorHandle {
  load: (bytes: Uint8Array, file_name: string) => Promise<void>;
  toBytes: () => Promise<Uint8Array>;
  newWorkbook: (file_name?: string) => Promise<void>;
  isDirty: () => boolean;
  markSaved: () => void;
  destroy: () => void;
}

export function createEditor(container: HTMLElement, host: EditorHost, file_name = 'Book1.xlsx'): CreateEditorHandle {
  const doc = new SpreadsheetEditor();
  doc.fileName = file_name;
  const instance = mount(Standalone, {
    target: container,
    props: { host, document: doc },
  });
  let destroyed = false;
  return {
    async load(bytes, name) {
      await doc.open(new File([bytes], name));
      doc.fileName = name;
    },
    async toBytes() {
      return await doc.toBytes();
    },
    async newWorkbook(name) {
      doc.replaceWorkbook(blankWorkbook(), name ?? doc.fileName);
      doc.dirty = true;
    },
    isDirty() {
      return !!doc.dirty;
    },
    markSaved() {
      doc.dirty = false;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unmount(instance);
    },
  };
}
