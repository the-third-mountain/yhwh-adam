import { showWorkspaceDialog } from '../../yhwh-default/src/preview-dialog.js';
import { installTabDrag } from '../../yhwh-default/src/tab-drag.js';
import { fileIcons } from '../../yhwh-default/src/file-icons.js';
import { ArrowUp, ArrowUpRight, ChevronDown, Link2, Plus, Search, Settings2, X, createElement } from 'lucide';
import { HOME, legacyPath, normalize } from './bridge.mjs';
import { rememberQuickFile, showQuickFind } from './quick-find.js';
import { mountGuide } from '../../lib/nsh.cjs';
import { undo, redo } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

const escape = value => String(value).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
const directoryOf = path => path.slice(0, path.lastIndexOf('/')) || HOME;
const icon = ([tag, attrs, children]) => createElement([tag, {
  ...attrs, class: 'file-control-icon', 'aria-hidden': 'true', focusable: 'false',
}, children]).outerHTML;

function sheet(title) {
  let dialog = document.querySelector('#mobile-dialog');
  if (!dialog) { dialog = document.createElement('dialog'); dialog.id = 'mobile-dialog'; document.body.append(dialog); }
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<header><h2 id="mobile-dialog-title">${escape(title)}</h2><button type="button" aria-label="Close">${icon(X)}</button></header><div class="mobile-sheet-content"></div>`;
  dialog.setAttribute('aria-labelledby', 'mobile-dialog-title');
  dialog.querySelector('header button').onclick = () => dialog.close();
  showWorkspaceDialog(dialog); return dialog;
}
export function pickPath(storage, kind, cwd = HOME, name = '') {
  return new Promise(resolve => {
    const dialog = sheet(kind === 'save' ? 'Save as' : kind === 'directory' ? 'Choose folder' : 'Open file');
    const content = dialog.querySelector('.mobile-sheet-content');
    let result = null, generation = 0;
    dialog.addEventListener('close', () => resolve(result), { once: true });
    async function render(path) {
      cwd = path; const token = ++generation;
      const entries = await storage.list(path); if (token !== generation || !dialog.open) return;
      content.innerHTML = `<p class="mobile-picker-path">${escape(path)}</p><div class="mobile-picker-list"></div><form><label>${kind === 'save' ? 'Filename' : 'Path'}<input name="path" aria-label="Path" value="${escape(kind === 'save' ? name : path)}" required></label><button class="primary">${kind === 'save' ? 'Save' : 'Open'}</button><p role="alert"></p></form>`;
      const list = content.querySelector('.mobile-picker-list');
      const row = (label, handler, icon) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.innerHTML = `${icon || ''}<span>${escape(label)}</span>`;
        button.onclick = () => Promise.resolve().then(handler).catch(error => { content.querySelector('[role=alert]').textContent = error.message; });
        list.append(button);
      };
      if (path !== HOME) row('Parent folder', () => render(normalize('..', path)), fileIcons.parent);
      if (kind === 'directory') row('Use this folder', () => { result = path; dialog.close(); });
      for (const item of entries.filter(item => !item.name.startsWith('.')).sort((a,b) => Number(b.directory)-Number(a.directory) || a.name.localeCompare(b.name))) {
        if (kind === 'directory' && !item.directory) continue;
        row(item.name, () => {
          if (item.directory) return render(item.path);
          if (kind === 'save') { content.querySelector('input').value = item.name; return; }
          result = item.path; dialog.close();
        }, item.directory ? fileIcons.folder : fileIcons.file);
      }
      content.querySelector('form').onsubmit = async event => {
        event.preventDefault();
        try {
          const path = normalize(content.querySelector('input').value, cwd), stat = await storage.stat(path);
          if (stat?.directory) { if (kind === 'directory') { result = path; dialog.close(); } else await render(path); return; }
          if (kind !== 'save' && !stat) throw new Error('File not found.');
          if (kind === 'directory') throw new Error('Choose a folder.');
          if (kind === 'save' && stat && !content.querySelector('[data-overwrite]')) {
            content.querySelector('[role=alert]').textContent = 'This file already exists. Tap Overwrite to replace it.';
            const button = content.querySelector('form > button'); button.textContent = 'Overwrite'; button.dataset.overwrite = path; return;
          }
          if (kind === 'save' && stat && content.querySelector('[data-overwrite]').dataset.overwrite !== path) { delete content.querySelector('[data-overwrite]').dataset.overwrite; throw new Error('Filename changed. Tap Save again to review this destination.'); }
          result = path; dialog.close();
        } catch (error) { content.querySelector('[role=alert]').textContent = error.message; }
      };
    }
    render(cwd).catch(error => { content.textContent = error.message; });
  });
}

function installAndroidFiles(app, storageButton) {
  const files = document.querySelector('#files');
  const list = files.querySelector('#file-list');
  const pathForm = files.querySelector('#location-form');
  const location = pathForm.querySelector('#location');
  const filter = files.querySelector('.file-filter');
  const source = files.querySelector('#file-source');
  const query = files.querySelector('#file-filter');
  const view = files.querySelector('#file-view');
  const up = files.querySelector('[data-command="parent"]');
  const select = files.querySelector('[data-command="files-select-mode"]');
  const bookmark = files.querySelector('.directory-footer');
  const shortcuts = files.querySelector('.file-parent-row');
  const tools = document.createElement('header');
  tools.id = 'android-file-tools';
  tools.innerHTML = `<h2>Files</h2><button type="button" data-command="mobile-create" aria-label="Create in this folder">${icon(Plus)}</button>
    <button type="button" data-command="mobile-files-actions" aria-label="Files actions">${icon(Settings2)}</button>
    <button type="button" data-command="mobile-close-files" aria-label="Close files">${icon(X)}</button>`;
  files.prepend(tools);
  tools.querySelector('h2').after(select);
  for (const option of view.options) option.textContent = option.value === 'icons' ? 'Icons' : 'List';
  const viewPicker = view.closest('label');
  viewPicker.querySelector('code').outerHTML = fileIcons.list;
  viewPicker.insertAdjacentHTML('beforeend', icon(ChevronDown));
  tools.querySelector('[data-command="mobile-files-actions"]').before(viewPicker);

  const path = document.createElement('div');
  path.className = 'android-file-path';
  const trail = document.createElement('nav');
  trail.className = 'android-file-breadcrumbs';
  trail.setAttribute('aria-label', 'Folder path');
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.setAttribute('aria-label', 'Edit folder path');
  edit.setAttribute('aria-controls', pathForm.id);
  edit.innerHTML = fileIcons.shell;
  edit.onclick = () => {
    pathForm.hidden = false;
    location.focus();
    location.select();
  };
  up.innerHTML = icon(ArrowUp);
  path.append(up, trail, edit);
  tools.after(path, pathForm, filter, shortcuts);
  if (storageButton) shortcuts.after(storageButton);
  shortcuts.append(bookmark);
  location.autocapitalize = 'off';
  location.autocomplete = 'off';
  location.enterKeyHint = 'go';
  query.autocapitalize = 'off';
  query.enterKeyHint = 'search';
  filter.querySelector('.file-filter-command').insertAdjacentHTML('afterbegin', icon(Search));
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = 'Go';
  submit.hidden = true;
  filter.append(submit);
  const syncFilter = () => {
    const find = source.value === 'find';
    query.placeholder = find ? 'Path pattern' : 'Filter this folder';
    submit.hidden = !find;
    if (viewPicker.dataset.view !== view.value) {
      viewPicker.querySelector('.file-control-icon').outerHTML = view.value === 'icons' ? fileIcons.grid : fileIcons.list;
      viewPicker.dataset.view = view.value;
    }
  };
  filter.addEventListener('change', syncFilter);
  view.addEventListener('change', syncFilter);

  const empty = document.createElement('p');
  empty.id = 'android-files-empty';
  empty.textContent = 'Empty folder';
  list.after(empty);
  const syncEmpty = () => {
    const label = query.value ? 'No matching names' : 'Empty folder';
    if (empty.textContent !== label) empty.textContent = label;
  };
  query.addEventListener('input', syncEmpty);

  // Keep the shared row menu, selection, expansion and drag handlers for the
  // explicit controls. The folder name itself enters the directory on a tap.
  list.addEventListener('click', event => {
    const row = event.target.closest('[data-directory="true"]');
    const tab = app.active();
    if (!row || event.button || event.target.closest('button, input') || tab.fileSelectionMode
        || event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return;
    event.stopImmediatePropagation();
    app.navigate(row.dataset.path, tab, true, true).catch(error => app.notice(error.message));
  }, { capture: true });

  let pathKey;
  return () => {
    syncFilter();
    syncEmpty();
    const tab = app.active();
    const root = tab.worldRoot || tab.systemRoot || HOME;
    const cwd = tab.cwd;
    const key = `${tab.id}\0${root}\0${cwd}`;
    up.disabled = root === cwd;
    if (key === pathKey) return;
    pathKey = key;
    const folders = cwd.slice(root.length).split('/').filter(Boolean);
    let destination = root;
    const crumbs = [root === HOME ? '/' : root.split('/').at(-1), ...folders].map((name, index) => {
      if (index) destination = normalize(name, destination);
      const target = destination;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.title = target;
      if (target === cwd) button.setAttribute('aria-current', 'location');
      button.onclick = () => {
        if (target === cwd) edit.click();
        else app.navigate(target, tab, true, true).catch(error => app.notice(error.message));
      };
      return button;
    });
    trail.replaceChildren(...crumbs);
    trail.scrollLeft = trail.scrollWidth;
  };
}

function wikiCompletion(editor) {
  const { state } = editor;
  const { head, empty } = state.selection.main;
  if (!empty || editor.composing || state.selection.ranges.length !== 1) return null;
  const line = state.doc.lineAt(head);
  const before = /\[\[([^\[\]|#]*)$/.exec(line.text.slice(0, head - line.from));
  if (!before) return null;
  for (let node = syntaxTree(state).resolveInner(head, -1); node; node = node.parent) {
    if (['InlineCode', 'CodeBlock', 'FencedCode'].includes(node.name)) return null;
  }
  const remainder = line.text.slice(head - line.from);
  const existing = /^([^\[\]|#]*)(?=[|#]|\]\])/.exec(remainder);
  const target = before[1];
  const slash = target.lastIndexOf('/') + 1;
  return {
    from: head - target.length, to: head + (existing?.[1].length || 0),
    prefix: target.slice(0, slash), query: target.slice(slash), closing: existing ? '' : ']]',
  };
}

function installWikiSuggestions(app, toolbar) {
  const strip = document.createElement('div');
  strip.className = 'android-wiki-suggestions';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'Wiki link suggestions');
  strip.hidden = true;
  strip.onpointerdown = event => event.preventDefault();
  toolbar.before(strip);
  const installed = new WeakSet();
  let listing, request, frame;
  async function render() {
    const tab = app.active(), editor = tab?.editor;
    const token = Symbol();
    request = token;
    const hide = () => { strip.hidden = true; strip.replaceChildren(); };
    if (!editor || !editor.hasFocus && !strip.contains(document.activeElement)
        || tab.file.language !== 'markdown' || tab.file.mode === 'reading') return hide();
    const completion = wikiCompletion(editor);
    if (!completion) return hide();
    const root = tab.worldRoot || HOME;
    const parent = directoryOf(tab.file.path);
    const { prefix, query } = completion;
    let directory;
    try { directory = prefix.startsWith('/') ? normalize(`.${prefix}`, root) : normalize(prefix, parent); }
    catch { return hide(); }
    if (root !== HOME && directory !== root && !directory.startsWith(root + '/')) return hide();
    const source = directory === tab.cwd ? tab.entries : null;
    if (listing?.tab !== tab || listing.directory !== directory || listing.source !== source) {
      listing = { tab, directory, source, entries: source || app.files.list(tab.id, directory).catch(() => []) };
    }
    const entries = await listing.entries;
    if (request !== token || app.active()?.editor !== editor) return;
    const needle = query.toLocaleLowerCase();
    const lowerName = entry => entry.name.toLocaleLowerCase();
    const matches = entries.filter(entry => !entry.directory && !entry.broken && entry.path !== tab.file.path
      && !/[\[\]|#]/.test(entry.name) && lowerName(entry).includes(needle))
      .sort((a, b) => Number(lowerName(b).startsWith(needle)) - Number(lowerName(a).startsWith(needle))
        || a.name.localeCompare(b.name))
      .slice(0, 6);
    if (!matches.length) return hide();
    strip.replaceChildren(...matches.map(entry => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = entry.name;
      button.title = entry.path;
      button.onclick = () => {
        const current = wikiCompletion(editor);
        if (request !== token || app.active()?.editor !== editor || current?.from !== completion.from
            || current.to !== completion.to || current.query !== query || current.prefix !== prefix) return;
        const insert = prefix + entry.name + completion.closing;
        editor.dispatch({ changes: { from: completion.from, to: completion.to, insert },
          selection: { anchor: completion.from + insert.length + (editor.state.sliceDoc(completion.to, completion.to + 2) === ']]' ? 2 : 0) },
          userEvent: 'input.complete' });
        editor.focus();
        hide();
      };
      return button;
    }));
    strip.hidden = false;
  }
  const schedule = () => {
    request = null;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(render);
  };
  return () => {
    const editor = app.getEditor();
    if (editor && !installed.has(editor)) {
      installed.add(editor);
      editor.dispatch({ effects: StateEffect.appendConfig.of(EditorView.updateListener.of(update => {
        if (update.focusChanged || update.docChanged || update.selectionSet) schedule();
      })) });
    }
    schedule();
  };
}

export function installMobile(app, storage, { compact = false, androidLayout = false } = {}) {
  const body = document.body;
  body.classList.toggle('android-mobile', androidLayout);
  for (const id of ['be-root', 'be-yhwh']) app.commands.delete(id);
  const closeDrawer = () => { if (app.active()?.showFiles) app.run('toggle-files'); };
  const closeSheets = () => { for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close(); };
  const command = (id, name, run) => app.addCommand({ id, name, run });
  const android = storage.platform === 'android', ios = storage.platform === 'ios';
  const sharedLabel = () => storage.sharedPath ? 'Shared storage' : 'Grant shared storage access…';
  const storageButton = android || ios ? document.createElement('button') : null;
  if (storageButton) {
    storageButton.type = 'button';
    storageButton.className = 'mobile-storage-action';
    storageButton.dataset.command = android ? 'mobile-shared-storage' : 'mobile-open-folder';
    document.querySelector('#files .navigation-buttons').after(storageButton);
  }
  const updateStorageButton = () => {
    if (!storageButton) return;
    storageButton.textContent = android ? sharedLabel() : 'Open folder…';
    storageButton.hidden = android && !!storage.sharedPath;
  };
  updateStorageButton();
  const showFiles = async path => {
    if (app.active().worldRoot) await app.newTab(path);
    else await app.navigate(path);
    await app.run('focus-files');
  };
  const refreshFiles = async () => {
    await storage.refreshAccess();
    app.updateMobileHome(storage.home, storage.samuel);
    updateStorageButton();
    await app.refresh();
  };
  if (android) {
    command('mobile-app-files', 'App files', () => showFiles(HOME));
    command('mobile-shared-storage', 'Open shared storage', async () => {
      if (storage.sharedPath) return showFiles(storage.sharedPath);
      if (!storage.sharedAvailable) throw new Error('Android shared storage is unavailable right now.');
      if (storageButton.disabled) return;
      storageButton.disabled = true;
      try {
        const path = await storage.requestSharedStorage();
        app.updateMobileHome(storage.home, storage.samuel);
        updateStorageButton();
        if (path) await showFiles(path);
        else app.notice('Allow storage access for YHWH to browse shared storage.');
      } finally { storageButton.disabled = false; }
    });
  }
  if (ios) command('mobile-open-folder', 'Open folder from Files', async () => {
    const path = await storage.openFolder();
    if (path) await showFiles(path);
  });
  const header = document.createElement('nav'); header.id = 'mobile-workspace-tools'; header.setAttribute('aria-label', 'Workspace');
  header.innerHTML = `
    <button data-command="toggle-files" aria-label="Files" aria-controls="navigation-area">
      <span class="mobile-nav-icon" aria-hidden="true">${fileIcons.folder}</span>
    </button>
    <button data-command="${androidLayout ? 'mobile-find' : 'mobile-back'}" aria-label="${androidLayout ? 'Find file' : 'Back'}">
      <span class="mobile-nav-icon" aria-hidden="true">${androidLayout ? icon(Search) : fileIcons.parent}</span>
    </button>
    ${androidLayout ? '' : `<button data-command="new-file" aria-label="New file"><span class="mobile-nav-icon" aria-hidden="true">${fileIcons.newFile}</span></button>`}
    <button data-command="mobile-tabs" aria-label="Manage tabs">
      <span class="mobile-nav-icon" id="mobile-tab-count" aria-hidden="true">1</span>
    </button>
    <button data-command="mobile-actions" aria-label="Open menu">
      <span class="mobile-nav-icon" aria-hidden="true">${androidLayout ? '<span class="ld-mark"></span>' : fileIcons.more}</span>
    </button>`;
  document.querySelector('#workspace').before(header);
  const files = header.querySelector('[data-command="toggle-files"]');
  const count = header.querySelector('#mobile-tab-count');
  const nav = document.createElement('nav'); nav.id = 'mobile-nav'; nav.setAttribute('aria-label', 'Shell');
  nav.innerHTML = `
    <button type="button" data-command="initial-actions" aria-label="bin">bin</button>
    <button type="button" data-command="initial-command" aria-label="sh">sh</button>
    <button type="button" data-command="initial-draw" aria-label="Draw a gesture">𐤔</button>
    <button type="button" data-command="initial-new" aria-label="New action">+</button>`;
  const toolbar = document.createElement('nav'); toolbar.id = 'mobile-editor-toolbar'; toolbar.setAttribute('aria-label', 'Editing tools');
  toolbar.innerHTML = '<div class="mobile-editor-tools"><button data-command="mobile-undo" aria-label="Undo">↶</button><button data-command="mobile-redo" aria-label="Redo">↷</button><button data-command="mobile-bold" aria-label="Bold"><b>B</b></button><button data-command="mobile-link" aria-label="Insert link">[[ ]]</button><button data-command="follow-editor-link" aria-label="Open link at cursor">↗</button><button data-command="choose-view-mode" aria-label="Choose document view">◫</button><button data-command="save" aria-label="Save file">Save</button><button data-command="mobile-hide-keyboard" aria-label="Hide keyboard">⌄</button></div>';
  const languageControls = document.querySelector('#language-controls');
  const energyControl = document.querySelector('.energy-control');
  document.querySelector('.personality').append(energyControl);
  if (androidLayout) {
    const tools = toolbar.querySelector('.mobile-editor-tools');
    const link = tools.querySelector('[data-command="mobile-link"]');
    link.innerHTML = icon(Link2);
    link.insertAdjacentHTML('afterend', `<button type="button" data-command="mobile-link-file" aria-label="Find a file to link">${icon(Search)}</button>`);
    const keyboard = toolbar.querySelector('[data-command="mobile-hide-keyboard"]');
    keyboard.innerHTML = icon(ChevronDown);
    tools.append(languageControls);
    toolbar.append(keyboard);
  } else toolbar.append(languageControls);
  // Retain the editor selection when tapping the toolbar.
  toolbar.onpointerdown = event => { if (!languageControls.contains(event.target)) event.preventDefault(); };
  body.append(toolbar, nav);
  const syncFiles = androidLayout ? installAndroidFiles(app, storageButton) : null;
  const syncWiki = androidLayout ? installWikiSuggestions(app, toolbar) : null;
  if (androidLayout) {
    command('mobile-close-files', 'Close files', closeDrawer);
    command('mobile-find', 'Find a file', () => showQuickFind({ app, sheet, storage }));
  }
  let editTools;
  if (compact) {
    body.classList.add('compact-mobile');
    const titlebar = body.querySelector('.titlebar');
    const presence = document.createElement('dialog');
    presence.id = 'mobile-presence';
    presence.setAttribute('aria-label', 'YHWH controls');
    presence.innerHTML = '<header class="mobile-presence-heading"><h2>YHWH</h2><button type="button" aria-label="Close YHWH controls">×</button></header>';
    presence.querySelector('button').onclick = () => presence.close();
    presence.append(titlebar);
    body.append(presence);
    titlebar.addEventListener('click', event => {
      const command = event.target.closest('button[data-command]')?.dataset.command;
      if (command && command !== 'play-mode-song') presence.close();
    });
    command('mobile-presence', 'YHWH controls', () => showWorkspaceDialog(presence));

    const documentToolbar = document.querySelector('#document > .document-toolbar');
    const titleRow = document.querySelector('#title-row');
    documentToolbar.prepend(titleRow);
    editTools = document.createElement('button');
    editTools.type = 'button';
    editTools.className = 'mobile-edit-tools';
    editTools.textContent = 'Aa';
    editTools.setAttribute('aria-label', 'Editing tools');
    editTools.setAttribute('aria-controls', toolbar.id);
    editTools.onclick = () => {
      body.classList.toggle('mobile-tools-open');
      sync();
    };
    documentToolbar.querySelector('#view-mode').before(editTools);
  }
  const sync = () => {
    count.textContent = app.tabs.length;
    const visible = !document.querySelector('#navigation-area').hidden;
    files.setAttribute('aria-expanded', String(visible));
    const tab = app.active();
    body.classList.toggle('mobile-dot-hidden', !visible && tab?.focusView !== 'document');
    const reading = tab?.file?.mode === 'reading';
    toolbar.hidden = visible || !tab?.editor || tab.focusView !== 'document' || compact && reading;
    if (editTools) {
      editTools.hidden = toolbar.hidden || reading;
      editTools.setAttribute('aria-expanded', String(body.classList.contains('mobile-tools-open') || body.classList.contains('keyboard-open')));
    }
    for (const button of toolbar.querySelectorAll('.mobile-editor-tools > button')) {
      const markdown = tab?.file?.language === 'markdown';
      const wikiAction = androidLayout && ['mobile-link', 'mobile-link-file'].includes(button.dataset.command);
      button.hidden = reading && button.dataset.command !== 'choose-view-mode' || wikiAction && !markdown;
    }
    if (visible) syncFiles?.();
    syncWiki?.();
  };
  new MutationObserver(sync).observe(document.querySelector('#navigation-area'), { attributes: true, attributeFilter: ['hidden'] });
  for (const event of ['focus', 'tab', 'close', 'navigate', 'change', 'save', 'view']) app.on(event, sync);
  app.on('view', tab => { if (tab === app.active() && tab.focusView !== 'document') closeDrawer(); });
  const focusFiles = tab => {
    if (tab?.showFiles && !tab.file && !document.querySelector('dialog[open]')) {
      document.querySelector('#file-list').focus({ preventScroll: true });
    }
  };
  app.on('focus', focusFiles);
  focusFiles(app.active());
  app.on('open', file => {
    if (androidLayout) {
      rememberQuickFile(file);
      if (file !== app.active()?.file) return;
    }
    body.classList.remove('mobile-tools-open'); closeDrawer(); closeSheets(); sync();
  });
  let start;
  body.addEventListener('touchstart', event => {
    const touch = event.touches[0];
    start = event.touches.length === 1 && !document.querySelector('dialog[open]')
      && !event.target.closest('#mode-song-width, .android-file-breadcrumbs, .file-filter, input')
      && (touch.clientX < 24 || event.target.closest('#navigation-area'))
      ? { x: touch.clientX, y: touch.clientY } : null;
  }, { passive: true });
  body.addEventListener('touchend', event => {
    if (!start) return;
    const touch = event.changedTouches[0], dx = touch.clientX-start.x, dy = touch.clientY-start.y;
    if (Math.abs(dx) > 75 && Math.abs(dy) < 50) {
      if (dx > 0 && !app.active().showFiles) app.run('toggle-files');
      else if (dx < 0) closeDrawer();
    }
    start = null;
  }, { passive: true });
  body.addEventListener('touchcancel', () => { start = null; }, { passive: true });
  command('mobile-back', 'Back', () => {
    const dialog = document.querySelector('dialog[open]'); if (dialog) { dialog.close(); return; }
    const tab = app.active();
    if (tab.showFiles && (!androidLayout || !body.classList.contains('keyboard-open'))) { closeDrawer(); return; }
    if (document.activeElement?.isContentEditable || body.classList.contains('keyboard-open')) {
      document.activeElement?.blur();
      return;
    }
    if (app.workspaceClearMode(tab) === 'preview') return app.clearWorkspaceView(tab);
    if (tab.pluginView?.id === tab.focusView) return app.run('focus-document');
    return app.run('back');
  });
  command('mobile-tabs', 'Manage tabs', () => {
    const dialog = sheet('Tabs'), content = dialog.querySelector('.mobile-sheet-content');
    const list = document.createElement('div'), rows = new Map();
    const status = document.createElement('div');
    status.className = 'mobile-tab-status';
    status.setAttribute('role', 'status');
    list.className = 'mobile-tab-list';
    function reorder(id, gap) {
      if (!app.reorderTab(id, gap)) return;
      const index = app.tabs.findIndex(tab => tab.id === id);
      status.textContent = `${app.tabTitle(app.tabs[index])} moved to position ${index + 1} of ${app.tabs.length}`;
    }
    function makeRow(tab) {
      const row = document.createElement('div'); row.className = 'mobile-tab-row';
      const title = app.tabTitle(tab);
      row.dataset.tabId = tab.id;
      row.dataset.dragLabel = title;
      const button = document.createElement('button'); button.className = 'mobile-tab-title';
      button.textContent = `${tab.dirty ? '● ' : ''}${title}`; button.setAttribute('aria-current', String(tab.id === app.active().id));
      button.onclick = () => { document.querySelector(`#tabs [data-tab="${tab.id}"]`).click(); dialog.close(); };
      const close = document.createElement('button'); close.textContent = '×'; close.setAttribute('aria-label', `Close ${title}`);
      close.onclick = () => { dialog.close(); document.querySelector(`#tabs [data-close-tab="${tab.id}"]`).click(); };
      const grip = document.createElement('button'), controls = document.createElement('div');
      grip.className = 'tab-drag-handle'; grip.textContent = '⠿';
      grip.setAttribute('aria-label', `Reorder ${title}`);
      grip.setAttribute('aria-expanded', 'false');
      controls.className = 'mobile-tab-moves'; controls.hidden = true;
      grip.onclick = () => {
        const open = controls.hidden;
        for (const other of list.querySelectorAll('.mobile-tab-moves')) other.hidden = true;
        for (const other of list.querySelectorAll('.tab-drag-handle')) other.setAttribute('aria-expanded', 'false');
        controls.hidden = !open;
        grip.setAttribute('aria-expanded', String(open));
      };
      for (const [gapOffset, icon, label] of [[-1, '↑', 'Move up'], [2, '↓', 'Move down']]) {
        const move = document.createElement('button'); move.textContent = icon;
        move.setAttribute('aria-label', `${label}: ${title}`);
        move.onclick = () => reorder(tab.id, app.tabs.indexOf(tab) + gapOffset);
        controls.append(move);
      }
      row.append(grip, controls, button, close);
      rows.set(tab.id, row);
      return row;
    }
    function syncOrder() {
      const focused = list.contains(document.activeElement) && document.activeElement;
      for (const [id, row] of rows) {
        if (!app.tabs.some(tab => tab.id === id)) { row.remove(); rows.delete(id); }
      }
      for (const [index, tab] of app.tabs.entries()) {
        const row = rows.get(tab.id) || makeRow(tab), moves = row.querySelector('.mobile-tab-moves');
        row.querySelector('.tab-drag-handle').hidden = app.tabs.length < 2;
        row.querySelector('.mobile-tab-title').setAttribute('aria-current', String(tab === app.active()));
        moves.firstChild.disabled = index === 0;
        moves.lastChild.disabled = index === app.tabs.length - 1;
        if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
      }
      if (focused && list.contains(focused)) {
        const next = focused.disabled ? focused.closest('.mobile-tab-row').querySelector('.tab-drag-handle') : focused;
        next.focus({ preventScroll: true });
      }
    }
    syncOrder();
    const unsubscribe = ['tab-order', 'focus', 'close'].map(event => app.on(event, syncOrder));
    dialog.addEventListener('close', () => unsubscribe.forEach(off => off()), { once: true });
    content.append(list, status);
    installTabDrag(list, { vertical: true, handle: '.tab-drag-handle', move: reorder });
    const add = document.createElement('button');
    add.textContent = '+ New tab'; add.dataset.mailCommand = 'new-tab';
    add.onclick = () => { dialog.close(); app.run('new-tab'); }; content.append(add);
  });
  const merchShortcut = document.querySelector('#merch-shortcut');
  merchShortcut.addEventListener('click', event => {
    if (event.target.closest('[data-merch-store]')) merchShortcut.closest('dialog').close();
  });
  const houseReminder = document.querySelector('#house-reminder');
  houseReminder.addEventListener('click', () => houseReminder.closest('dialog')?.close());
  function menu(title, entries) {
    const dialog = sheet(title), content = dialog.querySelector('.mobile-sheet-content');
    for (const [label, id, disabled] of entries) {
      if (id === 'eternal' && !app.commands.has(id)) continue;
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.mailCommand = id;
      button.disabled = Boolean(disabled);
      button.onclick = () => { dialog.close(); app.run(id); };
      content.append(button);
    }
    return content;
  }
  if (androidLayout) {
    const createNamed = folder => {
      const title = folder ? 'New folder' : 'New Markdown note';
      const tab = app.active(), directory = tab.cwd;
      const dialog = sheet(title);
      const content = dialog.querySelector('.mobile-sheet-content');
      content.innerHTML = `<p class="android-create-path">${escape(document.querySelector('#location').dataset.current || directory)}</p>
        <form class="android-create-form"><label>Name
          <div><input name="name" required autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done">${folder ? '' : '<span aria-hidden="true">.md</span>'}</div>
        </label><p role="alert"></p><button type="submit" class="primary">Create</button></form>`;
      const form = content.querySelector('form');
      const input = form.elements.name;
      const submit = form.querySelector('[type="submit"]');
      const status = form.querySelector('[role="alert"]');
      input.focus();
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        const name = input.value.trim();
        if (!name) { status.textContent = 'Enter a name.'; return; }
        submit.disabled = true;
        status.textContent = '';
        try {
          const result = await window.yhwh.call('name:create', tab.id, { directory,
            kind: folder ? 'place' : 'thing', type: folder ? 'none' : 'plain',
            name: folder || /\.md$/i.test(name) ? name : name + '.md',
          });
          if (form.isConnected && dialog.open) dialog.close();
          if (!app.tabs.includes(tab)) return;
          if (folder) {
            if (app.active() === tab) await app.showFilesAt(result.path, { tab });
            else await app.refresh(tab);
          } else if (app.active() === tab) await app.openFile(result.path, tab, { edit: true, keepDirectory: true, newTab: tab.dirty });
          else await app.refresh(tab);
        } catch (error) {
          if (form.isConnected && dialog.open) status.textContent = error.message;
          else app.notice(error.message);
        } finally { submit.disabled = false; }
      };
    };
    command('mobile-create', 'Create', () => menu('Create', [
      ['New Markdown note…', 'mobile-new-note'], ['New folder…', 'mobile-new-folder'],
      ['New file', 'new-file'], ['Import files…', 'mobile-import'],
    ]));
    command('mobile-new-note', 'New Markdown note', () => createNamed(false));
    command('mobile-new-folder', 'New folder', () => createNamed(true));
  }
  command('mobile-library', 'Mobile /lib', () => menu('/lib', [
    ['Commands', 'palette'], ['logos', 'logos'], ['/dev/llm', 'eternal'], ['Manuals', 'man'], ['Hotkeys', 'hotkeys'],
    ['Shell directories (~ . @ /)', 'shell-directory-help'], ['In the margins', 'margins'],
  ]));
  command('mobile-files-actions', 'Files actions', () => {
    const locations = android ? [[sharedLabel(), 'mobile-shared-storage'], ['App files', 'mobile-app-files']]
      : ios ? [['Open folder…', 'mobile-open-folder']] : [];
    const leave = app.active().worldRoot ? [['Leave folder root', 'leave-world']] : [];
    const tab = app.active();
    const fileOptions = androidLayout ? [
      ['Paste files here', 'files-paste'],
      ['Refresh folder', 'refresh'],
      [tab.config.values.show_hidden === 'true' ? 'Hide hidden files' : 'Show hidden files', 'toggle-hidden'],
    ] : [];
    menu('Files actions', [
      ...locations, ['Places', 'places'], ['Add name', 'add-name'], ...leave,
      ['grep · Search files', 'grep'], ['sed · Rename files', 'sed'], ...fileOptions,
      ['Import files…', 'mobile-import'], ['Export or share file…', 'mobile-share'],
      ['Files and backups', 'mobile-guide'],
    ]);
  });
  command('mobile-workspace-history', 'Workspace history', () => {
    const actions = [...document.querySelectorAll('#interface-history button')];
    menu('Workspace history', actions.map(button => [
      button.getAttribute('aria-label'), button.dataset.command, button.disabled,
    ]));
  });
  command('mobile-clear-preview', 'Clear preview', () => {
    const tab = app.active();
    if (app.workspaceClearMode(tab) === 'preview') return app.clearWorkspaceView(tab);
  });
  command('mobile-actions', 'Mobile menu', () => {
    const presence = compact ? [['YHWH controls', 'mobile-presence']] : [];
    const preview = app.workspaceClearMode(app.active()) === 'preview' ? [['Clear preview', 'mobile-clear-preview']] : [];
    const routes = [['/lib', 'mobile-library'], ['/etc', 'settings'], ['/var', 'var-directory']];
    if (androidLayout) routes.push(['/dev/llm', 'eternal'], ['/media', 'yhwh-songs']);
    const content = menu('YHWH', [
      ...routes,
      ['Files actions', 'mobile-files-actions'], ['Workspace history', 'mobile-workspace-history'],
      ...preview, ...presence, ['Help and shortcuts', 'help'],
    ]);
    if (androidLayout) {
      const routeGrid = document.createElement('div');
      routeGrid.className = 'android-menu-routes';
      for (const [, id] of routes) {
        const button = content.querySelector(`[data-mail-command="${id}"]`);
        if (button) routeGrid.append(button);
      }
      content.prepend(routeGrid);
      const sites = document.createElement('div');
      sites.className = 'android-menu-sites';
      for (const domain of ['thedynamiclinker.com', 'wethenameless.com']) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.url = `https://${domain}/`;
        button.innerHTML = `<span>${domain}</span>${icon(ArrowUpRight)}`;
        sites.append(button);
      }
      content.append(sites);
    }
    content.append(merchShortcut, houseReminder);
  });
  command('mobile-guide', 'Mobile files and backups', () => {
    const location = android
      ? 'Grant shared storage access to browse and edit the files on your phone. The <code>~</code> shortcut opens shared storage with access granted. Open <strong>App files</strong> under <strong>Files actions</strong> for files saved in YHWH’s own storage.'
      : ios ? 'Find your notes in Files → On My iPhone/iPad → YHWH. In YHWH, tap <strong>Open folder…</strong> to edit a folder in place through Files.'
        : '<code>/</code> opens the browser’s local workspace.';
    const dialog = sheet('Files and backups');
    dialog.querySelector('.mobile-sheet-content').innerHTML = `<p>${location} Use Import files to copy files into the current folder, or Export or share file to send a saved file elsewhere.</p><p>Save edits before leaving. YHWH keeps a recovery draft if the operating system stops the app. Trash moves files to the hidden <code>.Trash</code> folder at the top of their storage location. Enable hidden files to recover them.</p><p>Keep exported backups of app files. Uninstalling removes app-owned files and settings.</p>`;
  });
  command('open-guide', 'Open the mobile guide', () => app.run('mobile-guide'));
  for (const id of ['cycle-terminal', 'toggle-terminal', 'expand-terminal', 'toggle-maximized-terminal', 'focus-terminal', 'toggle-navigation']) {
    command(id, 'Open sh', () => app.run('initial-command'));
  }
  for (const id of ['edit-fan-mail', 'edit-sinai', 'edit-horeb', 'edit-help-copy']) {
    command(id, 'Edit application source copy (desktop)', () => app.notice('Edit the application source in the desktop checkout, then rebuild the apps.'));
  }
  command('mobile-connect', 'Desktop /dev/llm guide', () => {
    const dialog = sheet('/dev/llm on your computer');
    const content = dialog.querySelector('.mobile-sheet-content');
    const guide = document.createElement('div');
    content.append(guide);
    mountGuide(guide, 'Talk with an agent')?.focus();
    const share = document.createElement('button');
    share.type = 'button';
    share.textContent = 'Export or share current file';
    share.onclick = () => { dialog.close(); app.run('mobile-share'); };
    content.append(share);
  });
  command('eternal-help', '/dev/llm · Help', () => app.run('mobile-connect'));
  command('leave-world', 'Leave folder root', async () => {
    const tab = app.active(); Object.assign(tab, await window.yhwh.call('world:leave', tab.id));
    tab.history = [tab.cwd]; tab.historyIndex = 0; await app.navigate(tab.cwd);
  });
  command('mobile-share', 'Export or share file', () => app.active().file ? window.yhwh.call('file:external', app.active().file.path, { shareOnly: true }) : app.notice('Open and save a file first.'));
  command('mobile-import', 'Import files from device', () => {
    const input = document.createElement('input'); input.type = 'file'; input.multiple = true;
    input.onchange = async () => {
      let count = 0;
      for (const file of input.files) {
        try {
          if (file.size > 64 * 1024 * 1024) throw new Error('Import files smaller than 64 MiB.');
          const path = normalize(file.name, app.active().cwd);
          if (await storage.stat(path)) throw new Error(`${file.name} already exists. Rename it before importing.`);
          await storage.write(path, new Uint8Array(await file.arrayBuffer())); count++;
        } catch (error) { app.notice(error.message); return; }
      }
      await app.refresh(); app.notice(`Imported ${count} file${count === 1 ? '' : 's'}.`);
    };
    input.click();
  });
  const wrap = (before, after = before) => {
    const editor = app.getEditor(); if (!editor) return;
    const selection = editor.state.selection.main, text = editor.state.sliceDoc(selection.from, selection.to);
    editor.dispatch({ changes: { from: selection.from, to: selection.to, insert: before + text + after }, selection: { anchor: selection.from + before.length, head: selection.to + before.length } }); editor.focus();
  };
  command('mobile-bold', 'Bold selection', () => wrap('**'));
  command('mobile-link', 'Insert wiki link', () => wrap('[[', ']]'));
  if (androidLayout) command('mobile-link-file', 'Find a file to link', () => {
    const tab = app.active(), editor = tab.editor;
    if (!editor || tab.file.language !== 'markdown' || tab.file.mode === 'reading') return;
    const { doc, selection } = editor.state;
    const { from, to } = selection.main;
    const label = doc.sliceString(from, to).trim().replace(/[\[\]|\r\n]/g, ' ');
    showQuickFind({ app, sheet, storage, onChoose(path) {
      if (app.active()?.editor !== editor || !doc.eq(editor.state.doc)) throw new Error('The editor changed. Choose the link again.');
      const parent = directoryOf(tab.file.path);
      const rooted = tab.worldRoot ? path.slice(tab.worldRoot.length) : path;
      const relative = directoryOf(path) === parent ? path.slice(parent === HOME ? 1 : parent.length + 1) : rooted;
      const target = relative.replace(/[%#|\[\]]/g, char => encodeURIComponent(char));
      const insert = `[[${target}${label ? `|${label}` : ''}]]`;
      editor.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.complete' });
      editor.focus();
    } });
  });
  command('mobile-undo', 'Undo', () => { const editor = app.getEditor(); if (editor) { undo(editor); editor.focus(); } });
  command('mobile-redo', 'Redo', () => { const editor = app.getEditor(); if (editor) { redo(editor); editor.focus(); } });
  command('mobile-hide-keyboard', 'Hide keyboard', () => {
    if (androidLayout) body.classList.remove('mobile-tools-open');
    document.activeElement?.blur();
    sync();
  });

  // Recover unsaved work after the OS evicts the WebView. Recovery pauses
  // autosave until the draft has been reviewed and explicitly saved.
  let drafts;
  const draftKey = 'yhwh:mobile:drafts-v2';
  try {
    const saved = localStorage.getItem(draftKey);
    drafts = saved ? JSON.parse(saved) : JSON.parse(localStorage.getItem('yhwh:mobile:drafts') || '[]').map(draft => ({ ...draft, path: legacyPath(draft.path) }));
  } catch { drafts = []; }
  const pendingDrafts = new Map(drafts.map(draft => [draft.path, draft]));
  let draftTimer;
  const persistDraft = () => {
    clearTimeout(draftTimer);
    const current = new Map(pendingDrafts);
    for (const tab of app.tabs.filter(tab => tab.dirty && tab.editor)) current.set(tab.file.path, { path: tab.file.path, text: tab.editor.state.doc.toString(), modified: tab.file.modified });
    try { localStorage.setItem(draftKey, JSON.stringify([...current.values()])); } catch { app.notice('Recovery storage is full. Save your changes.'); }
  };
  app.on('change', () => { clearTimeout(draftTimer); draftTimer = setTimeout(persistDraft, 250); });
  for (const event of ['save', 'open', 'close']) app.on(event, persistDraft);
  document.addEventListener('visibilitychange', () => { if (document.hidden) persistDraft(); });
  if (drafts.length) {
    const dialog = sheet('Recover unsaved edits'), content = dialog.querySelector('.mobile-sheet-content');
    content.innerHTML = '<p>YHWH found unsaved edits from a previous session. Recovery opens an editor buffer for review.</p>';
    for (const draft of drafts) {
      const button = document.createElement('button'); button.textContent = `Recover ${draft.path}`;
      button.onclick = async () => {
        dialog.close(); const tab = await app.newTab(HOME);
        try {
          if (!await storage.stat(draft.path)) { app.notice('The original file is missing. Recreate it before recovering this draft.'); return; }
          if (!await app.openFile(draft.path, tab) || !tab.editor) return;
          tab.file.modified = draft.modified;
          tab.autosaveError = 'Recovered draft: review and Save to resume autosave.';
          pendingDrafts.delete(draft.path);
          tab.editor.dispatch({ changes: { from: 0, to: tab.editor.state.doc.length, insert: draft.text } }); tab.editor.focus();
        } catch (error) { app.notice(error.message); }
      }; content.append(button);
    }
  }
  const viewport = () => {
    const view = window.visualViewport;
    document.documentElement.style.setProperty('--mobile-height', `${view?.height || window.innerHeight}px`);
    const occluded = view?.scale === 1 && window.innerHeight - view.height > 120;
    body.classList.toggle('keyboard-open', body.dataset.nativeKeyboard === 'open' || occluded);
    sync();
  };
  window.visualViewport?.addEventListener('resize', viewport); window.addEventListener('resize', viewport);
  window.addEventListener('yhwh:mobile-viewport', viewport);
  viewport();
  return refreshFiles;
}
