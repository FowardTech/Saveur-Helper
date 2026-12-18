// Runs in the page with the dropdown's <input> as `el` (Playwright: locator.evaluate). Returns the texts of the options that THIS dropdown
// lists, nothing else on the page: a form often holds several dropdowns, and a phone field's country-code list must never be read as
// the answers to "What is your gender?". Looked for in this order: the list the input points at (aria-controls / aria-owns), else the
// visible list closest to the input.
(el) => {
  const shown = (e) => {
    if (!e) return false;
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    if (e.closest('[hidden], [aria-hidden="true"]')) return false;
    return window.__noLayout ? true : e.getClientRects().length > 0;
  };
  const texts = (scope) => Array.from(scope.querySelectorAll('[role=option]')).filter(shown)
    .map((o) => (o.innerText || o.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const ids = ((el.getAttribute('aria-controls') || '') + ' ' + (el.getAttribute('aria-owns') || '')).split(/\s+/).filter(Boolean);
  for (const id of ids) {
    const owned = document.getElementById(id);
    if (owned) {
      const got = texts(owned);
      if (got.length) return got;
    }
  }
  const r = el.getBoundingClientRect();
  const dist = (e) => {
    const b = e.getBoundingClientRect();
    return Math.abs(b.top - r.bottom) + Math.abs(b.left - r.left) * 0.25;
  };
  const lists = Array.from(document.querySelectorAll('[role=listbox], [class*=menu], [class*=dropdown-menu]'))
    .filter((l) => shown(l) && l.querySelector('[role=option]'))
    .sort((a, b) => dist(a) - dist(b));
  if (lists.length) {
    const got = texts(lists[0]);
    if (got.length) return got;
  }
  return [];
}
