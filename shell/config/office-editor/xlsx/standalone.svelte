<script lang="ts">
  // The spreadsheet application shell: title bar with the file commands,
  // ribbon, formula bar, grid, sheet tabs and status bar, plus the overlays
  // (dialogs, context menu). File I/O lives here because it is the only part
  // that touches browser file pickers.
  import { onMount } from 'svelte';
  import '@xlsx/ui/tokens.css';
  import { EditorController, type EditorHost } from '@xlsx/core/controller.svelte.ts';
  import { setEditor } from '@xlsx/core/context.ts';
  import { blankWorkbook } from '@xlsx/core/editor.svelte.ts';
  import { printWorkbook } from '@xlsx/core/print.ts';
  import DialogHost from '@xlsx/dialogs/DialogHost.svelte';
  import GridView from '@xlsx/grid/GridView.svelte';
  import ChartsheetView from '@xlsx/ui/ChartsheetView.svelte';
  import { i18n, t } from '@xlsx/i18n/i18n.svelte.ts';
  import Ribbon from '@xlsx/ribbon/Ribbon.svelte';
  import CommentsPane from '@xlsx/ui/CommentsPane.svelte';
  import ContextMenu from '@xlsx/ui/ContextMenu.svelte';
  import ValidationAlert from '@xlsx/ui/ValidationAlert.svelte';
  import WatchWindow from '@xlsx/ui/WatchWindow.svelte';
  import NavigationPane from '@xlsx/ui/NavigationPane.svelte';
  import FormulaBar from '@xlsx/ui/FormulaBar.svelte';
  import PivotFieldsPane from '@xlsx/ui/PivotFieldsPane.svelte';
  import Icon from '@xlsx/ui/Icon.svelte';
  import SheetTabs from '@xlsx/ui/SheetTabs.svelte';
  import StatusBar from '@xlsx/ui/StatusBar.svelte';

  let { host, document: workbook } = $props<{ host: EditorHost; document: EditorController['doc'] }>();

  const ctl = new EditorController(workbook);
  setEditor(ctl);
  const doc = ctl.doc;

  let fileMenu = $state(false);

  ctl.host = host;

  let bookCounter = 1;
  function nextBookName(): string {
    bookCounter++;
    return `Book${bookCounter}.xlsx`;
  }

  function fileMenuRun(fn: () => void) {
    fileMenu = false;
    fn();
  }

  onMount(() => {
    // Lets browser automation drive and inspect the editor during development.
    if (import.meta.env.DEV) Object.assign(window, { __xlEditor: ctl });
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (doc.dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  });

  // Excel's toolbars never take the keyboard from the sheet: pressing a button
  // must leave arrows and typing going to the grid. Dialogs keep their own focus.
  function keepGridFocus(e: MouseEvent): void {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('input, textarea, select, [contenteditable], [role="dialog"]')) return;
    if (e.target.closest('button, [role="menuitem"], [role="option"]')) e.preventDefault();
  }

  // A menu that closes takes its focused item with it; hand the keyboard back to the grid.
  function regainFocus(e: FocusEvent): void {
    if (e.relatedTarget !== null) return;
    queueMicrotask(() => {
      if (document.activeElement === document.body && !ctl.dialog) ctl.gridFocusRequest++;
    });
  }

  // After a command runs, the grid takes the keyboard again (unless it opened a dialog or a drop-down).
  function refocusAfterCommand(e: MouseEvent): void {
    if (!(e.target instanceof Element)) return;
    const button = e.target.closest('button, [role="menuitem"]');
    if (!button || button.closest('[role="dialog"], input, textarea, select')) return;
    if (button.hasAttribute('aria-expanded') || button.hasAttribute('aria-haspopup')) return;
    queueMicrotask(() => {
      if (!ctl.dialog && !ctl.menu) ctl.gridFocusRequest++;
    });
  }

  let root = $state<HTMLDivElement>();
  $effect(() => {
    const node = root;
    if (!node) return;
    node.addEventListener('mousedown', keepGridFocus);
    node.addEventListener('focusout', regainFocus);
    node.addEventListener('click', refocusAfterCommand);
    return () => {
      node.removeEventListener('click', refocusAfterCommand);
      node.removeEventListener('mousedown', keepGridFocus);
      node.removeEventListener('focusout', regainFocus);
    };
  });
</script>

<div
  class="xl-editor app"
  role="application"
  bind:this={root}
>
  <header class="titlebar">
    <div class="file">
      <button class="xl-btn file-btn" onclick={() => (fileMenu = !fileMenu)} aria-expanded={fileMenu}>{t('file')}</button>
      {#if fileMenu}
        <div class="xl-menu file-menu" role="menu">
          <button class="xl-menu-item" onclick={() => fileMenuRun(host.newWorkbook)}>{t('newWorkbook')}<span class="shortcut">⌘N</span></button>
          <button class="xl-menu-item" onclick={() => fileMenuRun(host.open)}>{t('openEllipsis')}<span class="shortcut">⌘O</span></button>
          <div class="xl-menu-sep"></div>
          <button class="xl-menu-item" onclick={() => fileMenuRun(host.save)}>{t('save')}<span class="shortcut">⌘S</span></button>
          <button class="xl-menu-item" onclick={() => fileMenuRun(host.saveAs)}>{t('saveAsEllipsis')}<span class="shortcut">⇧⌘S</span></button>
          <button class="xl-menu-item" onclick={() => fileMenuRun(() => void download())}>{t('downloadCopy')}</button>
          <div class="xl-menu-sep"></div>
          <button class="xl-menu-item" onclick={() => fileMenuRun(host.print)}>{t('printEllipsis')}<span class="shortcut">⌘P</span></button>
          <div class="xl-menu-sep"></div>
          <p class="disclaimer">{t('notAffiliated')}</p>
        </div>
      {/if}
    </div>
    <div class="quick">
      <button class="xl-btn icon" title={t('save')} onclick={host.save}><Icon name="save" /></button>
      <button class="xl-btn icon" title={t('undo')} disabled={!doc.canUndo} onclick={() => doc.undo()}><Icon name="undo" /></button>
      <button class="xl-btn icon" title={t('redo')} disabled={!doc.canRedo} onclick={() => doc.redo()}><Icon name="redo" /></button>
    </div>
    <div class="name">{doc.fileName}{doc.dirty ? ` — ${t('edited')}` : ''}</div>
    <select class="xl-input lang" bind:value={i18n.locale} aria-label={t('language')}>
      <option value="en">English</option>
      <option value="ja">日本語</option>
    </select>
  </header>

  <Ribbon />
  {#if ctl.showFormulaBar && ctl.shownChartsheet === null}
    <FormulaBar />
  {/if}
  <div class="workspace">
    <div class="grid">
      {#if ctl.shownChartsheet !== null}
        <ChartsheetView index={ctl.shownChartsheet} />
      {:else}
        <GridView />
      {/if}
    </div>
    {#if ctl.pivotFieldList && ctl.activePivot}
      <PivotFieldsPane />
    {/if}
    {#if ctl.commentsPane}
      <CommentsPane />
    {/if}
    {#if ctl.navigationPane}
      <NavigationPane />
    {/if}
  </div>
  <SheetTabs />
  <StatusBar />

  <DialogHost />
  <ContextMenu />
  <ValidationAlert />
  {#if ctl.watchWindow}<WatchWindow />{/if}

</div>

<style>
  .app {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    overflow: hidden;
    background: var(--xl-bg);
  }

  .titlebar {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 8px;
    /* Neutral, not an accent-filled band: a colored full-width title bar is
       the signature of the Microsoft apps. */
    background: var(--xl-ribbon);
    border-bottom: 1px solid var(--xl-border);
    color: var(--xl-text);
    flex: none;
  }

  .file {
    position: relative;
  }

  .file-btn {
    color: var(--xl-text);
    font-weight: 600;
  }

  .file-menu {
    position: absolute;
    top: 100%;
    left: 0;
    min-width: 220px;
    z-index: 50;
    color: var(--xl-text);
  }
  .disclaimer {
    max-width: 220px;
    margin: 0;
    padding: 4px 12px 6px;
    font-size: 11px;
    line-height: 1.4;
    color: var(--xl-text-3);
    white-space: normal;
  }

  .quick {
    display: flex;
    gap: 2px;
  }

  .quick .xl-btn {
    color: var(--xl-text);
  }

  .name {
    flex: 1;
    text-align: center;
    font-size: 13px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .lang {
    height: 22px;
    font-size: 12px;
  }

  .workspace {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .grid {
    position: relative;
    min-width: 0;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

</style>
