<script lang="ts">
  import { onMount } from 'svelte';
  import type { EditorModel } from '@office-kit/docx-editor';
  import EditorCanvas from '$lib/editor/EditorCanvas.svelte';
  import RibbonIcon from '$lib/editor/RibbonIcon.svelte';
  import StatusBar from '$lib/editor/StatusBar.svelte';
  import InsertDialogs from '$lib/editor/insert/InsertDialogs.svelte';
  import HomeDialogs from '$lib/editor/ribbon/tabs/home/HomeDialogs.svelte';
  import Ruler from '$lib/editor/Ruler.svelte';
  import { TABS } from '$lib/editor/ribbon/tabs';
  import { PANES } from '$lib/editor/panes/registry';
  import { EditorSession, setSession, type PaneSide } from '$lib/editor/session.svelte';
  import { locale, setLocale, t } from '$lib/editor/i18n/index.svelte';
  import { storedLocale } from '$lib/i18n';
  import '$lib/editor/ribbon.css';
  import '$lib/editor/review-view.css';

  let { host, fileName } = $props<{ host: { open(): void; save(): void; newDocument(): void }; fileName: string }>();

  const session = new EditorSession();
  setSession(session);
  session.fileName = fileName;

  let tab = $state('home');
  let appEl = $state<HTMLDivElement | null>(null);
  let appTop = $state(0);

  export function applyModel(model: EditorModel, name: string): void {
    session.load(model, name);
  }

  export function getSession(): EditorSession {
    return session;
  }

  const visibleTabs = $derived(TABS.filter((x) => !x.when || (session.tick >= 0 && x.when(session))));
  // A contextual tab that stops applying (the caret left the table) falls back
  // to Home, as Word does.
  const current = $derived(visibleTabs.find((x) => x.id === tab) ?? visibleTabs[0] ?? TABS[0]);
  // Opening a header or footer brings up its contextual tab, as in Word.
  $effect(() => {
    if (session.headerFooter) tab = 'headerFooter';
  });
  // Selecting a picture, chart, SmartArt or shape brings up its format tab, as in Word.
  const OBJECT_TAB: Readonly<Record<string, string>> = {
    picture: 'pictureFormat',
    chart: 'chartDesign',
    smartArt: 'smartArtDesign',
    shape: 'shapeFormat',
    textBox: 'shapeFormat',
    ink: 'shapeFormat',
  };
  $effect(() => {
    const kind = session.selectedObject?.kind;
    const objectTab = kind && OBJECT_TAB[kind];
    if (objectTab) tab = objectTab;
  });
  // Switching to the Outline view brings up its Outlining tab, as in Word.
  $effect(() => {
    if (session.viewMode === 'outline') tab = 'outlining';
  });

  onMount(() => {
    const siteLocale = storedLocale();
    if (siteLocale) setLocale(siteLocale);
  });

  function onGlobalKey(e: KeyboardEvent): void {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') session.openMenu = null;
    if (mod && (e.key.toLowerCase() === 'h' || e.key.toLowerCase() === 'f')) {
      e.preventDefault();
      session.pane.left = 'navigation';
    }
  }

  /** Close an open drop-down when the pointer goes down outside it. */
  function onGlobalPointer(e: PointerEvent): void {
    if (session.openMenu && !(e.target as Element).closest('.split')) session.openMenu = null;
  }

  /**
   * Ribbon buttons must not take focus from the page: Word keeps the text
   * selection while you click formatting buttons, and a focused button would
   * collapse the canvas selection before the command runs.
   */
  function keepSelection(e: MouseEvent): void {
    if ((e.target as Element).closest('button')) e.preventDefault();
  }

</script>

<svelte:window onkeydown={onGlobalKey} onpointerdown={onGlobalPointer} />

{#snippet pane(side: PaneSide)}
  {@const id = session.pane[side]}
  {@const Pane = id ? PANES[id] : undefined}
  {#if Pane}<aside class="pane {side}"><Pane /></aside>{/if}
{/snippet}

<div class="wk-app" class:marks={session.showMarks} class:ja={locale() === 'ja'} class:field-codes={session.showFieldCodes} {...session.displayAttrs} bind:this={appEl} style="--app-top: {appTop}px">
  <!-- Title bar: Quick Access Toolbar, document name, search (Word for Mac). -->
  <header class="titlebar" onmousedown={keepSelection} role="toolbar" tabindex="-1">
    <div class="qat">
      <button class="qb" onclick={() => host.newDocument()} title={t('action.new')} aria-label={t('action.new')}><RibbonIcon name="newDoc" size={18} /></button>
      <button class="qb" onclick={() => host.open()} title={t('action.open')} aria-label={t('action.open')}><RibbonIcon name="open" size={18} /></button>
      <button class="qb" onclick={() => host.save()} title={t('action.save')} aria-label={t('action.save')}><RibbonIcon name="save" size={18} /></button>
      <button class="qb" onclick={() => session.undo()} disabled={session.tick < 0 || !session.model?.canUndo()} title={`${t('action.undo')} (⌘Z)`} aria-label={t('action.undo')}><RibbonIcon name="undo" size={18} /></button>
      <button class="qb" onclick={() => session.redo()} disabled={session.tick < 0 || !session.model?.canRedo()} title={`${t('action.redo')} (⌘Y)`} aria-label={t('action.redo')}><RibbonIcon name="redo" size={18} /></button>
    </div>
    <input class="docname" bind:value={session.fileName} aria-label={t('doc.fileName')} spellcheck="false" />
    <label class="search">
      <RibbonIcon name="search" size={16} />
      <input
        placeholder={t('search.placeholder')}
        bind:value={session.search}
        onfocus={() => (session.pane.left = 'navigation')}
        aria-label={t('search.placeholder')}
      />
    </label>
  </header>

  <!-- Ribbon tabs, with Comments / Download on the right like Word's Comments / Share. -->
  <div class="tabs" onmousedown={keepSelection} role="toolbar" tabindex="-1">
    <div class="tablist" role="tablist">
      {#each visibleTabs as x (x.id)}
        <button class="tab" class:contextual={!!x.when} class:active={current.id === x.id} role="tab" aria-selected={current.id === x.id} onclick={() => (tab = x.id)}>{t(x.label)}</button>
      {/each}
    </div>
    <div class="tab-actions">
      <button class="pill" onclick={() => session.togglePane('right', 'comments')} class:on={session.pane.right === 'comments'}><RibbonIcon name="comment" size={16} />{t('action.comments')}</button>
      <button class="pill" onclick={() => host.save()}><RibbonIcon name="share" size={16} />{t('action.download')}</button>
    </div>
  </div>

  <!-- Ribbon body. Word for Mac shows no group captions; groups are split by rules. -->
  <div class="ribbon" onmousedown={keepSelection} role="toolbar" tabindex="-1">
    <current.component />
  </div>

  <!-- Editing surface -->
  <div class="workspace">
    {@render pane('left')}
    <div class="surface">
      {#if session.showRuler && session.model}<Ruler />{/if}
      {#if session.model}
        <EditorCanvas model={session.model} />
      {:else}
        <p class="loading">Loading editor…</p>
      {/if}
    </div>
    {@render pane('right')}
  </div>

  <StatusBar />
  <InsertDialogs />
  <HomeDialogs />
</div>

<style>
  /* Word for Mac (light appearance) chrome. */
  .wk-app {
    /* Measured from Word for Mac 16 (light appearance). */
    --chrome: #e8e8e8;
    --chrome-line: #cccccc;
    --control-line: #c8c8c8;
    --hover: #dadada;
    --pressed: #c8c8c8;
    --text: #262626;
    --icon: #6b6b6b;
    --muted: #6e6e6e;
    --accent: #365695;
    --canvas-bg: #ececec;
    --status-bg: #f5f5f5;
    --status-line: #c1c1c1;
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--chrome);
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
    font-size: 13px;
    color: var(--text);
    /* The site root is `color-scheme: dark`, which gives native selects and
       inputs light default text; on this light UI their values were unreadable. */
    color-scheme: light;
  }


  .titlebar {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 12px;
    height: 38px;
    padding: 0 12px;
    outline: none;
  }
  .qat { display: flex; align-items: center; gap: 2px; }
  .qb {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 26px;
    border: none;
    border-radius: 5px;
    background: none;
    cursor: pointer;
  }
  .qb:hover:not(:disabled) { background: var(--hover); }
  .qb:disabled { opacity: 0.35; cursor: default; }
  .docname {
    justify-self: center;
    width: 26ch;
    border: 1px solid transparent;
    border-radius: 4px;
    background: none;
    padding: 2px 6px;
    font: inherit;
    font-weight: 600;
    text-align: center;
    color: var(--text);
  }
  .docname:hover { border-color: var(--chrome-line); }
  .docname:focus { background: #fff; border-color: var(--accent); outline: none; }
  /* Word draws its search field without a box until it is focused. */
  .search {
    justify-self: end;
    display: flex;
    align-items: center;
    gap: 6px;
    width: min(240px, 100%);
    height: 26px;
    padding: 0 8px;
    border: 1px solid transparent;
    border-radius: 6px;
    color: var(--muted);
  }
  .search:focus-within { background: #fff; border-color: var(--control-line); }
  .search input::placeholder { color: var(--muted); }
  .search input { flex: 1; min-width: 0; border: none; outline: none; background: none; font: inherit; color: var(--text); }

  .tabs { outline: none; display: flex; align-items: flex-end; justify-content: space-between; padding: 0 8px; }
  .tablist { display: flex; gap: 4px; overflow-x: auto; }
  .tab {
    position: relative;
    padding: 6px 10px 8px;
    border: none;
    background: none;
    cursor: pointer;
    font-size: 14px;
    color: var(--text);
    white-space: nowrap;
  }
  .tab:hover { color: #000; }
  .tab.active { font-weight: 600; }
  /* Contextual tabs (Table Design, Picture Format …) are drawn in the accent color. */
  .tab.contextual { color: #5b7fbd; }
  .tab.active::after {
    content: '';
    position: absolute;
    left: 10px;
    right: 10px;
    bottom: 2px;
    height: 3px;
    border-radius: 2px;
    background: var(--accent);
  }
  .tab-actions { display: flex; gap: 8px; padding-bottom: 4px; }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 12px;
    border: 1px solid var(--control-line);
    border-radius: 6px;
    background: #fff;
    cursor: pointer;
    font-size: 14px;
  }
  .pill:hover:not(:disabled) { background: var(--hover); }
  .pill.on { background: var(--pressed); }
  .pill:disabled { opacity: 0.45; cursor: default; }

  .workspace { flex: 1; display: flex; min-height: 0; background: var(--canvas-bg); }
  .surface { flex: 1; overflow: auto; padding: 24px 24px 48px; }
  .loading { text-align: center; color: var(--muted); }

  /* Show/Hide ¶: a pilcrow at the end of every paragraph, as Word draws it. */
  .wk-app.marks :global(.wk-p)::after { content: '¶'; color: #7a7a7a; font-weight: normal; font-style: normal; }
  /* Japanese Word's paragraph mark is a return arrow. */
  .wk-app.marks.ja :global(.wk-p)::after { content: '↲'; }
</style>
