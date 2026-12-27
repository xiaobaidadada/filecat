import { mount, unmount } from 'svelte';
import Standalone from './standalone.svelte';
import { editorFor, openEditor } from '@office-kit/docx-editor';
import { newDocument } from '$lib/editor/new-document';
import { toUint8Array } from '@office-kit/docx';

export interface DocxStandaloneHost {
  open(): void;
  save(): void;
  newDocument(): void;
}

export function createEditor(container: HTMLElement, host: DocxStandaloneHost, file_name = 'Document1.docx') {
  const instance = mount(Standalone, {
    target: container,
    props: { host, fileName: file_name },
  });
  const api = instance as unknown as {
    applyModel(model: unknown, name: string): void;
    getSession(): { model: { doc: unknown } | null; fileName: string };
  };
  const session = api.getSession();
  let saved = true;
  let destroyed = false;
  return {
    async load(bytes: Uint8Array, name: string) {
      api.applyModel(openEditor(bytes), name);
      saved = true;
    },
    async toBytes() {
      const model = session.model;
      if (!model) throw new Error('文档尚未加载');
      return toUint8Array(model.doc);
    },
    async newDocument(name?: string) {
      api.applyModel(editorFor(newDocument()), name ?? session.fileName);
      saved = false;
    },
    isDirty() {
      return !saved;
    },
    markSaved() {
      saved = true;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unmount(instance);
    },
  };
}
