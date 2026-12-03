/**
 * Application module for admin documents; its exports are called by the server or related workflow.
 */

(function () {
  const allowedExtensions = new Set(['pdf', 'doc', 'docx']);

  document.querySelectorAll('.document-section').forEach((section) => {
    const search = section.querySelector('[data-document-search]');

    function filterDocuments() {
      const query = search.value.trim().toLowerCase();

      const rows = Array.from(
        section.querySelectorAll('.document-row')
      );

      rows.forEach((row) => {
        row.hidden = !row
          .querySelector('.document-details')
          .textContent
          .toLowerCase()
          .includes(query);
      });

      const visible = rows.filter(
        row => !row.hidden
      ).length;

      section.querySelector('[data-document-count]').textContent =
        (query ? visible + ' of ' : '') +
        rows.length +
        (rows.length === 1 ? ' document' : ' documents');

      section.querySelector('[data-document-empty]').hidden =
        rows.length !== 0;

      section.querySelector('[data-document-no-results]').hidden =
        rows.length === 0 || visible !== 0;
    }

    search.addEventListener('input', filterDocuments);
    filterDocuments();

    const form = section.querySelector('[data-document-form]');

    if (form) {
      const input = form.querySelector('input[type="file"]');
      const title = form.querySelector('[name="title"]');
      const message = form.querySelector('[data-upload-message]');

      input.addEventListener('change', () => {
        if (input.files[0] && !title.value.trim()) {
          title.value = input.files[0].name
            .replace(/\.[^.]+$/, '')
            .slice(0, 200);
        }
      });

      form.addEventListener('submit', (event) => {
        const file = input.files[0];

        const emailContent = form.elements.emailContent?.value.trim();
        if (!file && !emailContent) {
          event.preventDefault();
          message.textContent = form.elements.emailContent
            ? 'Add email content or choose a document.'
            : 'Choose a document.';
          return;
        }
        if (file && (!allowedExtensions.has(file.name.split('.').pop().toLowerCase()) || file.size > 10 * 1024 * 1024)) {
          event.preventDefault();

          message.textContent =
            'Choose a PDF, DOC, or DOCX file of 10 MB or smaller.';

          return;
        }

        message.textContent = file ? 'Uploading document…' : 'Saving newsletter…';

        form.querySelector('button[type="submit"]').disabled = true;
      });
    }
  });

  document.querySelectorAll('[data-delete-form]').forEach((form) => {
    form.addEventListener('submit', (event) => {
      if (!window.confirm(
        'Permanently delete this document and remove it from the public website?'
      )) {
        event.preventDefault();
      }
    });
  });
}());
