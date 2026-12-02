(function () {
  const form = document.querySelector('[data-content-form]');
  if (!form) return;
  const state = document.querySelector('[data-draft-state]');
  const panel = document.querySelector('[data-preview-panel]');
  const read = (name) => form.elements[name].value;
  const updatePreview = () => {
    document.querySelector('[data-preview-headline]').textContent = read('headline');
    document.querySelector('[data-preview-intro]').textContent = read('introduction');
    document.querySelector('[data-preview-mission]').textContent = read('mission');
    panel.hidden = false;
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  form.addEventListener('input', () => {
    state.textContent = 'Unsaved draft changes';
    state.classList.add('status-draft');
  });
  document.querySelector('[data-preview]').addEventListener('click', updatePreview);
  document.querySelector('[data-close-preview]').addEventListener('click', () => { panel.hidden = true; });
  document.querySelector('[data-save-draft]').addEventListener('click', () => {
    state.textContent = 'Draft preview only';
    window.alert('The editor is a frontend preview. Drafts are not saved to the database yet.');
  });
  document.querySelector('[data-publish]').addEventListener('click', () => {
    window.alert('Publishing is not connected yet. The live public website has not changed.');
  });
  document.querySelectorAll('[data-content-item]').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('[data-content-item]').forEach((item) => item.classList.remove('is-selected'));
      button.classList.add('is-selected');
      if (!button.textContent.includes('Home page')) {
        window.alert('This section is shown as a design preview. The first connected editor will be the home page.');
      }
    });
  });
}());
