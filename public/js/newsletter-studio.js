// Newsletter studio: a friendly editor for a newsletter's "Email content".
//
// Without JavaScript, staff edit the plain text box. With it, any
// <textarea data-newsletter-studio> becomes a set of fields (cover photo,
// introduction, up to three impact numbers, stories with photos) plus a live
// email preview. The fields are written back into the same text format the
// server already reads (services/newsletterLayout.js), so saving, sending
// and old newsletters work exactly as before:
//
//   @design field-notes
//   @photo islands            cover photo (optional)
//   Introduction paragraphs
//   @impact 120 | Books provided · Malaita   (up to three)
//   ## Story title
//   @photo water              story photo (optional)
//   Story paragraphs
(() => {
  const DESIGN = '@design field-notes';
  const MAX_STATS = 3;
  const MAX_STORIES = 6;
  const PREVIEW_URL = '/admin/documents/newsletters/preview';

  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children.flat()) if (child != null) node.append(child);
    return node;
  };

  // ---- Reading and writing the text format ----
  function sections(source) {
    return source.trim().split(/\n\s*\n|(?=^## )/m).flatMap((part) => {
      const block = part.trim();
      if (!block) return [];
      if (!block.startsWith('## ')) return [{ text: block, heading: false }];
      const [title, ...lines] = block.slice(3).split('\n');
      const rest = lines.join('\n').trim();
      return [{ text: title.trim(), heading: true }, ...(rest ? [{ text: rest, heading: false }] : [])];
    });
  }

  function parse(source, photoKeys) {
    const data = { cover: '', intro: [], stats: [], stories: [] };
    let story = null;
    // "@source 302" links a story to its field report. Keep it, never show it.
    const withSources = source.slice(DESIGN.length).replace(/^@source (\d{1,10})[ \t]*$\n?/gm, (line, id) => {
      return '@@source ' + id + '\n';
    });
    for (let section of sections(withSources)) {
      if (section.heading) {
        story = { title: section.text, photo: '', source: '', body: [] };
        data.stories.push(story);
        continue;
      }
      section = { ...section, text: section.text.replace(/^@@source (\d+)\n?/gm, (line, id) => {
        if (story && !story.source) story.source = id;
        return '';
      }).trim() };
      if (!section.text) continue;
      const [first, ...rest] = section.text.split('\n');
      const photo = /^@photo ([a-z]+|report-[1-9]\d{0,9}-[1-9]\d{0,9})$/.exec(first.trim());
      const stat = /^@impact (.{1,30}) \| (.{1,120})$/.exec(first.trim());
      if (photo && (photoKeys.includes(photo[1]) || photo[1].startsWith('report-'))) {
        if (story) story.photo = photo[1];
        else data.cover = photo[1];
      } else if (stat && !story && data.stats.length < MAX_STATS) {
        data.stats.push({ value: stat[1], label: stat[2] });
      } else {
        (story ? story.body : data.intro).push(section.text);
        continue;
      }
      const remainder = rest.join('\n').trim();
      if (remainder) (story ? story.body : data.intro).push(remainder);
    }
    return {
      cover: data.cover,
      intro: data.intro.join('\n\n'),
      stats: data.stats,
      stories: data.stories.map((s) => ({ title: s.title, photo: s.photo, source: s.source, body: s.body.join('\n\n') })),
    };
  }

  const tidy = (text) => text.replace(/\r/g, '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).join('\n\n');
  const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

  function serialize(data) {
    const intro = tidy(data.intro);
    const stats = data.stats.map((s) => ({ value: oneLine(s.value).replace(/\|/g, ''), label: oneLine(s.label).replace(/\|/g, '') }))
      .filter((s) => s.value && s.label);
    const stories = data.stories.map((s) => ({ title: oneLine(s.title).replace(/^#+\s*/, ''), photo: s.photo, source: s.source, body: tidy(s.body) }))
      .filter((s) => s.title || s.body);
    if (!intro && !stats.length && !stories.length) return '';
    return [
      DESIGN,
      ...(data.cover ? ['@photo ' + data.cover] : []),
      ...(intro ? [intro] : []),
      ...stats.map((s) => '@impact ' + s.value + ' | ' + s.label),
      ...stories.map((s) => '## ' + (s.title || 'Untitled story') + '\n' + (s.source ? '@source ' + s.source + '\n' : '')
        + (s.photo ? '@photo ' + s.photo + '\n' : '') + s.body),
    ].join('\n\n');
  }

  const words = (text) => (text.trim().match(/\S+/g) || []).length;

  // ---- The editor ----
  function studio(textarea) {
    const form = textarea.form;
    const photos = JSON.parse(textarea.dataset.photos || '{}');
    const photoKeys = Object.keys(photos);
    const max = Number(textarea.getAttribute('maxlength')) || 8000;
    const startsPlain = textarea.value.trim() && !textarea.value.startsWith(DESIGN + '\n') && textarea.value.trim() !== DESIGN;
    let data = startsPlain ? null : parse(textarea.value || DESIGN, photoKeys);

    const label = textarea.closest('label');
    const root = el('div', { class: 'studio' });
    const editor = el('div', { class: 'studio-editor' });
    const side = el('div', { class: 'studio-side' });
    const sources = JSON.parse(textarea.dataset.sources || '{}');
    const noText = textarea.hasAttribute('data-no-text');
    // A preview outside the form (the editor page) stays where the page put it.
    const outside = textarea.dataset.previewTarget && document.querySelector(textarea.dataset.previewTarget);
    const external = outside && !form.contains(outside);
    let frame = form.querySelector('[data-newsletter-preview]') || outside;
    if (!frame) frame = el('iframe', { class: 'newsletter-draft-preview', title: 'Newsletter email preview', sandbox: true });
    const status = (external && document.querySelector('[data-preview-status]')) || el('p', { class: 'studio-status', role: 'status', 'aria-live': 'polite' });
    if (external) {
      root.append(editor);
    } else {
      const sideHead = el('div', { class: 'studio-side-head' }, el('span', { class: 'studio-side-title', text: 'Email preview' }), status);
      side.append(sideHead, frame);
      root.append(editor, side);
    }

    // Put the studio where the text box was; keep the text box for "Edit as text".
    const host = label || textarea;
    host.before(root);
    const textPanel = el('div', { class: 'studio-text', hidden: true });
    textPanel.append(host);
    editor.after(textPanel);
    for (const help of form.querySelectorAll('[data-studio-help], [data-preview-email]')) help.hidden = true;

    const meter = el('span', { class: 'studio-meter' });
    const toggleText = el('button', { type: 'button', class: 'studio-link', text: 'Edit as text' });
    const toolbar = el('div', { class: 'studio-toolbar' }, meter, toggleText);

    function write() {
      if (data) textarea.value = serialize(data);
      textarea.dispatchEvent(new Event('newsletter:change'));
      const used = textarea.value.length;
      meter.textContent = used.toLocaleString() + ' / ' + max.toLocaleString() + ' characters';
      meter.classList.toggle('is-over', used > max);
      schedulePreview();
    }

    // Photo picker: small thumbnails plus "None".
    function photoPicker(name, current, onPick, { compact = false } = {}) {
      const group = el('div', { class: 'studio-photos' + (compact ? ' is-compact' : ''), role: 'radiogroup', 'aria-label': name });
      const options = [['', 'None'], ...photoKeys.map((key) => [key, photos[key].alt])];
      if (current && !Object.hasOwn(photos, current)) options.push([current, 'Previously selected photo unavailable']);
      for (const [key, alt] of options) {
        const id = 'p' + Math.random().toString(36).slice(2, 9);
        const input = el('input', { type: 'radio', id, name: 'studio-' + name + '-' + id.slice(0, 4), value: key, checked: key === current, class: 'visually-hidden' });
        input.addEventListener('change', () => { onPick(key); for (const o of group.querySelectorAll('.studio-photo')) o.classList.toggle('is-on', o.dataset.key === key); });
        const face = key && photos[key]
          ? el('img', { src: photos[key].thumbPath || '/img/newsletters/' + key + '-thumb.jpg', alt: '', loading: 'lazy', width: 160, height: 115 })
          : el('span', { class: 'studio-photo-none', text: key ? 'Unavailable' : 'No photo' });
        group.append(el('label', { class: 'studio-photo' + (key === current ? ' is-on' : ''), for: id, title: alt, 'data-key': key }, input, face,
          el('span', { class: 'visually-hidden', text: key ? alt : 'No photo' })));
      }
      // Same name for all radios in this group.
      const groupName = 'studio-' + name + '-' + Math.random().toString(36).slice(2, 7);
      for (const input of group.querySelectorAll('input')) input.name = groupName;
      return group;
    }

    // Which field report a story came from, linked so staff can check facts.
    function sourceChip(id) {
      if (!id) return null;
      const report = sources[id];
      const icon = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="10" height="12" rx="2"/><path d="M6 6h4M6 9h4"/></svg>';
      const chip = el('a', { class: 'studio-source', href: '/admin/entries/' + id, target: '_blank', rel: 'noopener', title: 'Open the source report in a new tab' });
      chip.innerHTML = icon;
      chip.append(el('span', { text: report
        ? 'From ' + report.project + ' · ' + report.date + (report.place ? ' · ' + report.place : '')
        : 'From field report #' + id }));
      return chip;
    }

    function field(labelText, control, hint) {
      return el('label', { class: 'studio-field' }, el('span', { class: 'studio-label', text: labelText }), control, hint ? el('small', { text: hint }) : null);
    }

    function grow(area) {
      const fit = () => { area.style.height = 'auto'; area.style.height = Math.min(area.scrollHeight + 2, 640) + 'px'; };
      area.addEventListener('input', fit);
      requestAnimationFrame(fit);
      return area;
    }

    function render() {
      editor.replaceChildren();
      if (!data) {
        editor.append(el('div', { class: 'studio-plain' },
          el('p', { text: 'This newsletter is written as plain text, without the designed layout.' }),
          el('button', { type: 'button', class: 'button button-secondary', text: 'Use the designed layout', onclick: () => {
            const old = parse(DESIGN, photoKeys);
            old.intro = textarea.value.trim();
            data = old; render(); write();
          } })));
        textPanel.hidden = false;
        toggleText.hidden = true;
        editor.append(toolbar);
        return;
      }

      // Cover
      editor.append(el('section', { class: 'studio-block' },
        el('h3', { class: 'studio-block-title', text: 'Cover photo' }),
        photoPicker('cover', data.cover, (key) => { data.cover = key; write(); })));

      // Introduction
      const intro = grow(el('textarea', { rows: 4, class: 'studio-input', placeholder: 'Open on one real moment from the field. Two or three sentences.' }));
      intro.value = data.intro;
      const introCount = el('small', { class: 'studio-count' });
      const countIntro = () => { introCount.textContent = words(intro.value) + ' words · aim for 30 to 55'; };
      intro.addEventListener('input', () => { data.intro = intro.value; countIntro(); write(); });
      countIntro();
      editor.append(el('section', { class: 'studio-block' },
        el('h3', { class: 'studio-block-title', text: 'Introduction' }), intro, introCount));

      // Impact numbers
      const statList = el('div', { class: 'studio-stats' });
      data.stats.forEach((stat, i) => {
        const value = el('input', { class: 'studio-input studio-stat-value', maxlength: 30, value: stat.value, placeholder: '120', 'aria-label': 'Number ' + (i + 1) });
        const what = el('input', { class: 'studio-input', maxlength: 120, value: stat.label, placeholder: 'Books provided · Malaita', 'aria-label': 'What it counts ' + (i + 1) });
        value.addEventListener('input', () => { stat.value = value.value; write(); });
        what.addEventListener('input', () => { stat.label = what.value; write(); });
        statList.append(el('div', { class: 'studio-stat' }, value, what,
          el('button', { type: 'button', class: 'studio-icon', 'aria-label': 'Remove number ' + (i + 1), title: 'Remove', text: '×',
            onclick: () => { data.stats.splice(i, 1); render(); write(); } })));
      });
      const addStat = data.stats.length < MAX_STATS
        ? el('button', { type: 'button', class: 'studio-add', text: '+ Add a number', onclick: () => { data.stats.push({ value: '', label: '' }); render(); write(); editor.querySelector('.studio-stat:last-child input')?.focus(); } })
        : null;
      editor.append(el('section', { class: 'studio-block' },
        el('h3', { class: 'studio-block-title', text: 'Impact numbers' }),
        el('p', { class: 'studio-hint', text: 'Up to three, shown large under the introduction. Use only numbers from approved reports.' }),
        statList, addStat));

      // Stories
      const storyList = el('div', { class: 'studio-stories' });
      data.stories.forEach((story, i) => {
        const title = el('input', { class: 'studio-input studio-story-title', maxlength: 120, value: story.title, placeholder: 'A specific headline: an action, a place, a detail', 'aria-label': 'Story ' + (i + 1) + ' headline' });
        const body = grow(el('textarea', { rows: 4, class: 'studio-input', placeholder: 'What people did, and why it helps. Leave a blank line between paragraphs.', 'aria-label': 'Story ' + (i + 1) + ' text' }));
        body.value = story.body;
        const count = el('small', { class: 'studio-count' });
        const countBody = () => { count.textContent = words(body.value) + ' words · aim for 35 to 75'; };
        title.addEventListener('input', () => { story.title = title.value; write(); });
        body.addEventListener('input', () => { story.body = body.value; countBody(); write(); });
        countBody();
        const move = (to) => { const [s] = data.stories.splice(i, 1); data.stories.splice(to, 0, s); render(); write(); };
        storyList.append(el('article', { class: 'studio-story' },
          el('div', { class: 'studio-story-head' },
            el('span', { class: 'studio-story-num', text: 'Story ' + (i + 1) }),
            el('div', { class: 'studio-story-tools' },
              el('button', { type: 'button', class: 'studio-icon', 'aria-label': 'Move story ' + (i + 1) + ' up', title: 'Move up', disabled: i === 0, text: '↑', onclick: () => move(i - 1) }),
              el('button', { type: 'button', class: 'studio-icon', 'aria-label': 'Move story ' + (i + 1) + ' down', title: 'Move down', disabled: i === data.stories.length - 1, text: '↓', onclick: () => move(i + 1) }),
              el('button', { type: 'button', class: 'studio-icon', 'aria-label': 'Remove story ' + (i + 1), title: 'Remove', text: '×', onclick: () => {
                if ((story.title || story.body) && !window.confirm('Remove this story?')) return;
                data.stories.splice(i, 1); render(); write();
              } }))),
          sourceChip(story.source),
          title,
          el('div', { class: 'studio-story-photo' }, el('span', { class: 'studio-label', text: 'Photo' }),
            photoPicker('story' + i, story.photo, (key) => { story.photo = key; write(); }, { compact: true })),
          body, count));
      });
      const addStory = data.stories.length < MAX_STORIES
        ? el('button', { type: 'button', class: 'studio-add', text: '+ Add a story', onclick: () => {
          data.stories.push({ title: '', photo: '', body: '' }); render(); write();
          editor.querySelector('.studio-story:last-child .studio-story-title')?.focus();
        } })
        : null;
      editor.append(el('section', { class: 'studio-block' },
        el('h3', { class: 'studio-block-title', text: 'Stories' }), storyList, addStory));

      editor.append(toolbar);
      toggleText.hidden = noText;
    }

    toggleText.addEventListener('click', () => {
      const showing = !textPanel.hidden;
      if (showing) {
        // Back to fields: read any hand edits from the text box.
        if (textarea.value.trim() && !textarea.value.startsWith(DESIGN + '\n') && textarea.value.trim() !== DESIGN) data = null;
        else data = parse(textarea.value || DESIGN, photoKeys);
        textPanel.hidden = true;
        root.classList.remove('is-text');
        toggleText.textContent = 'Edit as text';
        render();
      } else {
        textPanel.hidden = false;
        root.classList.add('is-text');
        toggleText.textContent = 'Back to the fields';
        for (const block of editor.querySelectorAll('.studio-block')) block.remove();
      }
      write();
    });
    textarea.addEventListener('input', () => write());
    form.querySelector('input[name="title"]')?.addEventListener('input', () => schedulePreview());

    // ---- Live preview through the existing preview endpoint ----
    let timer = 0;
    let last = '';
    let request = 0;
    function schedulePreview() {
      clearTimeout(timer);
      timer = setTimeout(refresh, 700);
    }
    async function refresh() {
      const title = form.querySelector('input[name="title"]')?.value.trim() || 'Untitled newsletter';
      const body = textarea.value;
      const key = title + '\n' + body;
      if (key === last) return;
      last = key;
      if (!body.trim()) {
        frame.srcdoc = '<!doctype html><meta charset="utf-8"><body style="font:15px system-ui;color:#5d6876;display:grid;place-items:center;height:90vh;margin:0">Start writing and the email appears here.</body>';
        status.textContent = '';
        return;
      }
      const mine = ++request;
      status.textContent = 'Updating…';
      try {
        const params = new URLSearchParams({ csrf: form.querySelector('input[name="csrf"]')?.value || '', title, emailContent: body });
        const response = await fetch(PREVIEW_URL, { method: 'POST', body: params, credentials: 'same-origin' });
        if (response.redirected || !response.ok) throw new Error('preview');
        const html = await response.text();
        if (mine !== request) return;
        frame.srcdoc = html;
        status.textContent = 'Up to date';
      } catch {
        if (mine === request) status.textContent = 'Preview unavailable. Your writing is safe.';
      }
    }

    render();
    write();
    clearTimeout(timer);
    // The draft page already shows a server-rendered preview; refresh only on change.
    if (frame.getAttribute('srcdoc')) last = (form.querySelector('input[name="title"]')?.value.trim() || 'Untitled newsletter') + '\n' + textarea.value;
    else if (root.offsetParent) refresh();
  }

  document.querySelectorAll('textarea[data-newsletter-studio]').forEach((area) => {
    if (area.form) studio(area);
  });

  // Composers that start closed render their preview when first opened.
  document.querySelectorAll('details').forEach((details) => {
    if (!details.querySelector('textarea[data-newsletter-studio]')) return;
    details.addEventListener('toggle', () => {
      if (details.open) details.querySelector('textarea[data-newsletter-studio]').dispatchEvent(new Event('input'));
    });
  });
})();
