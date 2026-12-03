// Newsletter flow: step 1 (choose reports, generate) and the editor
// (autosave, publish and replace dialogs, Edit / Preview switch on small
// screens). Everything still works as plain forms without this script.
(() => {
  // ---- Step 1: choose reports and generate ----
  const generate = document.querySelector('[data-generate-form]');
  if (generate) {
    const boxes = [...generate.querySelectorAll('input[name="reportIds"]')];
    const counts = generate.querySelectorAll('[data-selected-count]');
    const chipWrap = generate.querySelector('[data-selected-wrap]');
    const chipList = generate.querySelector('[data-selected-list]');
    const button = generate.querySelector('[data-generate-button]');
    const label = generate.querySelector('[data-generate-label]');
    const note = generate.querySelector('[data-generate-note]');
    const idleLabel = label.textContent;
    const idleNote = note.textContent;

    // Cards, chips and counts all follow the checkboxes in the full list.
    const sync = () => {
      const picked = boxes.filter((box) => box.checked);
      for (const count of counts) {
        count.textContent = picked.length + ' selected';
        count.classList.toggle('has-some', picked.length > 0);
      }
      for (const box of boxes) {
        generate.querySelector('[data-card="' + box.value + '"]')?.classList.toggle('is-on', box.checked);
      }
      chipWrap.hidden = !picked.length;
      chipList.replaceChildren(...picked.map((box) => {
        const item = document.createElement('li');
        const text = document.createElement('span');
        text.textContent = box.dataset.label;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '×';
        remove.setAttribute('aria-label', 'Remove ' + box.dataset.label);
        remove.addEventListener('click', () => { box.checked = false; sync(); });
        item.append(text, remove);
        return item;
      }));
    };
    boxes.forEach((box) => box.addEventListener('change', sync));
    sync();

    // Browse all reports: search, pillar filter and sort.
    const list = generate.querySelector('[data-browse-list]');
    if (list) {
      const items = [...list.children];
      const search = generate.querySelector('[data-browse-search]');
      const empty = generate.querySelector('[data-browse-empty]');
      let pillar = '';
      let sort = 'newest';
      const press = (group, active) => group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === active)));
      const apply = () => {
        const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
        let shown = 0;
        for (const item of items) {
          const match = (!pillar || item.dataset.pillar === pillar) && words.every((w) => item.dataset.search.includes(w));
          item.hidden = !match;
          if (match) shown += 1;
        }
        empty.hidden = shown > 0;
        const by = {
          newest: (a, b) => a.dataset.index - b.dataset.index,
          oldest: (a, b) => b.dataset.index - a.dataset.index,
          project: (a, b) => a.dataset.project.localeCompare(b.dataset.project) || a.dataset.index - b.dataset.index,
          place: (a, b) => a.dataset.place.localeCompare(b.dataset.place) || a.dataset.index - b.dataset.index,
        }[sort];
        list.append(...[...items].sort(by));
      };
      search.addEventListener('input', apply);
      generate.querySelector('[data-browse-pillars]').addEventListener('click', (event) => {
        const b = event.target.closest('button');
        if (!b) return;
        pillar = b.dataset.pillar;
        press(event.currentTarget, b);
        apply();
      });
      generate.querySelector('[data-browse-sort]').addEventListener('click', (event) => {
        const b = event.target.closest('button');
        if (!b) return;
        sort = b.dataset.sort;
        press(event.currentTarget, b);
        apply();
      });
      // Enter in the search box shouldn't submit the newsletter form.
      search.addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault(); });
      document.getElementById('browse-dialog')?.addEventListener('close', () => sync());
    }

    generate.addEventListener('submit', (event) => {
      const picked = boxes.filter((box) => box.checked).length;
      if (!picked) {
        event.preventDefault();
        note.textContent = 'Select at least one report first.';
        boxes[0]?.focus();
        return;
      }
      // Show the generating state in the button's place while the page waits.
      generate.classList.add('is-generating');
      generate.setAttribute('aria-busy', 'true');
      label.textContent = 'Generating newsletter…';
      note.textContent = 'Claude is reading ' + picked + (picked === 1 ? ' report' : ' reports') + '. This takes up to 25 seconds. Keep this page open.';
      setTimeout(() => { button.disabled = true; });
    });

    // Coming back with the browser's back button: reset the button.
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      generate.classList.remove('is-generating');
      generate.removeAttribute('aria-busy');
      button.disabled = false;
      label.textContent = idleLabel;
      note.textContent = idleNote;
    });
  }

  // ---- Dialogs and confirmations ----
  document.querySelectorAll('[data-open-dialog]').forEach((opener) => {
    const dialog = document.getElementById(opener.dataset.openDialog);
    if (!dialog?.showModal) return;
    opener.addEventListener('click', () => dialog.showModal());
  });
  document.querySelectorAll('[data-close-dialog]').forEach((closer) => {
    closer.addEventListener('click', () => closer.closest('dialog').close());
  });
  document.querySelectorAll('dialog.nl-dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  });
  document.querySelectorAll('form[data-confirm]').forEach((form) => {
    form.addEventListener('submit', (event) => {
      if (!window.confirm(form.dataset.confirm)) event.preventDefault();
    });
  });

  // ---- Edit / Preview switch (small screens) ----
  const workspace = document.querySelector('[data-workspace]');
  document.querySelectorAll('.nl-switch [data-view]').forEach((button, _, all) => {
    button.addEventListener('click', () => {
      workspace.dataset.view = button.dataset.view;
      for (const other of all) other.setAttribute('aria-pressed', String(other === button));
      window.scrollTo({ top: Math.min(window.scrollY, workspace.offsetTop - 120) });
    });
  });

  // ---- Editor: live title and autosave ----
  const form = document.querySelector('[data-newsletter-editor]');
  if (!form) return;
  const titleInput = form.elements.title;
  const content = form.elements.emailContent;
  titleInput.addEventListener('input', () => {
    const text = titleInput.value.trim() || 'Untitled newsletter';
    document.querySelectorAll('[data-live-title]').forEach((node) => { node.textContent = text; });
  });

  const url = form.dataset.autosave;
  if (!url) return;
  const status = document.querySelector('[data-save-status]');
  const snapshot = () => titleInput.value + '\u0000' + content.value;
  let saved = snapshot();
  let timer = 0;
  let saving = false;
  let leaving = false;

  const show = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle('is-error', error);
  };
  const body = () => new URLSearchParams({ csrf: form.elements.csrf.value, title: titleInput.value, emailContent: content.value });

  async function save() {
    clearTimeout(timer);
    if (leaving) return;
    if (saving) { timer = setTimeout(save, 500); return; }
    const current = snapshot();
    if (current === saved) { show('All changes saved'); return; }
    saving = true;
    show('Saving…');
    try {
      const response = await fetch(url, { method: 'POST', body: body(), credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || '');
      saved = current;
      const time = new Date(result.savedAt || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      show(snapshot() === saved ? 'Saved · ' + time : 'Saving…');
      if (snapshot() !== saved) timer = setTimeout(save, 800);
    } catch (error) {
      show(error.message || 'Couldn’t save. Trying again…', true);
      timer = setTimeout(save, 6000);
    } finally {
      saving = false;
    }
  }

  const changed = () => {
    show('Unsaved changes');
    clearTimeout(timer);
    timer = setTimeout(save, 1200);
  };
  form.addEventListener('input', changed);
  content.addEventListener('newsletter:change', changed);

  // Publishing or saving sends the latest text with the form itself.
  form.addEventListener('submit', () => { leaving = true; clearTimeout(timer); });
  // Leaving with unsaved edits: send them in the background.
  window.addEventListener('pagehide', () => {
    if (!leaving && snapshot() !== saved) navigator.sendBeacon?.(url, body());
  });
})();
