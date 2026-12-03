/**
 * Application module for newsletter draft; its exports are called by the server or related workflow.
 */

const draft = document.querySelector('[data-newsletter-draft]');
const preview = document.querySelector('[data-newsletter-preview]');
const previewStatus = document.querySelector('[data-newsletter-preview-status]');

draft.addEventListener('submit', async (event) => {
  const button = event.submitter;
  if (!button?.matches('[data-preview-email]')) return;

  // Keep the iframe sandboxed. A direct navigation to the preview endpoint
  // would be blocked by the site's frame protection.
  event.preventDefault();
  button.disabled = true;
  previewStatus.textContent = 'Updating preview…';
  try {
    const response = await fetch(button.formAction, {
      method: 'POST',
      body: new URLSearchParams(new FormData(draft)),
    });
    if (response.redirected || !response.ok) throw new Error('Preview unavailable');
    preview.srcdoc = await response.text();
    previewStatus.textContent = 'Preview updated.';
  } catch {
    previewStatus.textContent = 'Could not update the preview. Your edits are still here. Try again or save a private draft.';
  } finally {
    button.disabled = false;
  }
});
