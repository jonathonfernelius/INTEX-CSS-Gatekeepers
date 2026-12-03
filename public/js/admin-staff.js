/**
 * Application module for admin staff; its exports are called by the server or related workflow.
 */

(function () {
  document.querySelectorAll('[data-staff-form]').forEach((form) => {
    const mfa = form.elements.StaffMFA;
    const password = form.elements.password;
    const group = form.querySelector('[data-starter-password]');
    function syncPassword() {
      group.hidden = mfa.checked;
      password.disabled = mfa.checked;
      password.required = !mfa.checked && form.dataset.passwordRequired === 'true';
      if (mfa.checked) password.value = '';
    }
    mfa.addEventListener('change', syncPassword);
    syncPassword();
  });

  const panel = document.querySelector('.staff-list-panel');
  if (!panel) return;

  const search = panel.querySelector('[data-staff-search]');
  const clearance = panel.querySelector('[data-staff-clearance]');
  const count = panel.querySelector('[data-staff-count]');
  const noResults = panel.querySelector('[data-staff-no-results]');
  const rows = Array.from(panel.querySelectorAll('[data-staff-row]'));

  function applyFilters() {
    const query = search.value.trim().toLocaleLowerCase();
    const selectedClearance = clearance.value;
    let visible = 0;

    rows.forEach((row) => {
      const matchesText = row.textContent.toLocaleLowerCase().includes(query);
      const matchesClearance = !selectedClearance || row.dataset.clearance === selectedClearance;
      row.hidden = !(matchesText && matchesClearance);
      if (!row.hidden) visible += 1;
    });

    const filtered = Boolean(query || selectedClearance);
    count.textContent = filtered ? visible + ' of ' + rows.length + ' staff accounts' : rows.length + ' total';
    noResults.hidden = rows.length === 0 || visible !== 0;
  }

  search.addEventListener('input', applyFilters);
  clearance.addEventListener('change', applyFilters);
}());
