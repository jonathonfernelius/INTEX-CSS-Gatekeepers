// Newsletters page: web issues open in a reader dialog instead of a new page.
// Without this script the links open the full issue page as usual.
(() => {
  const reader = document.getElementById('nl-reader');
  if (!reader?.showModal) return;
  const frame = document.getElementById('nl-reader-frame');
  const title = document.getElementById('nl-reader-title');
  const date = document.getElementById('nl-reader-date');
  const pdf = document.getElementById('nl-reader-pdf');
  const page = document.getElementById('nl-reader-page');
  let opener = null;

  document.querySelectorAll('a[data-reader]').forEach((link) => {
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      opener = link;
      title.textContent = link.dataset.title;
      date.textContent = link.dataset.date;
      pdf.href = link.dataset.pdf;
      page.href = link.getAttribute('href');
      frame.src = link.dataset.reader;
      reader.showModal();
    });
  });

  reader.addEventListener('close', () => {
    frame.src = 'about:blank';
    opener?.focus();
  });
  reader.addEventListener('click', (event) => { if (event.target === reader) reader.close(); });
  reader.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', (event) => {
    const goTo = button.getAttribute('href');
    if (goTo) event.preventDefault();
    reader.close();
    if (goTo) {
      opener = null;
      document.querySelector(goTo)?.scrollIntoView({ behavior: 'smooth' });
      document.getElementById('subscribe-email')?.focus({ preventScroll: true });
    }
  }));
})();
