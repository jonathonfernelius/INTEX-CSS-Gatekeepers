// University projects board: filter the project cards in place.
//
// Without JavaScript the filter form submits as a plain GET, and discipline
// tags are links, so the server renders the matching cards either way.
(function () {
  'use strict';

  var form = document.querySelector('[data-board-filters]');
  var list = document.querySelector('[data-project-list]');
  if (!form || !list) return;

  var cards = Array.prototype.slice.call(list.children);
  var count = document.querySelector('[data-board-count]');
  var empty = document.querySelector('[data-board-empty]');
  var clear = form.querySelector('[data-filter-clear]');
  var discipline = form.elements.discipline;
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function radioValue(name) {
    var checked = form.querySelector('input[name="' + name + '"]:checked');
    return checked ? checked.value : '';
  }

  function apply() {
    var pillar = radioValue('pillar');
    var mode = radioValue('mode');
    var subject = discipline.value;
    var shown = 0;

    cards.forEach(function (card, index) {
      var match = (!pillar || card.dataset.pillar === pillar)
        && (!subject || card.dataset.disciplines.split(' ').indexOf(subject) !== -1)
        && (!mode || card.dataset.mode === mode);
      var wasHidden = card.hidden;
      card.hidden = !match;
      if (match) {
        shown += 1;
        if (wasHidden && !calm) {
          card.classList.remove('is-entering');
          card.style.animationDelay = (shown - 1) * 40 + 'ms';
          void card.offsetWidth; // restart the animation
          card.classList.add('is-entering');
        }
      }
    });

    list.querySelectorAll('[data-discipline]').forEach(function (tag) {
      tag.setAttribute('aria-pressed', String(tag.dataset.discipline === subject));
    });

    count.textContent = 'Showing ' + shown + ' of ' + cards.length + ' projects';
    empty.hidden = shown > 0;
    clear.hidden = !(pillar || mode || subject);

    // Keep the address in step so a filtered view can be shared.
    var params = new URLSearchParams();
    if (pillar) params.set('pillar', pillar);
    if (subject) params.set('discipline', subject);
    if (mode) params.set('mode', mode);
    var query = params.toString();
    history.replaceState(null, '', location.pathname + (query ? '?' + query : '') + location.hash);
  }

  function reset(event) {
    event.preventDefault();
    form.querySelectorAll('input[type="radio"][value=""]').forEach(function (input) { input.checked = true; });
    discipline.value = '';
    apply();
    form.querySelector('input[name="pillar"]').focus();
  }

  form.addEventListener('change', apply);
  form.addEventListener('submit', function (event) { event.preventDefault(); apply(); });
  clear.addEventListener('click', reset);
  var inlineClear = document.querySelector('[data-filter-clear-inline]');
  if (inlineClear) inlineClear.addEventListener('click', reset);

  // Clicking a discipline tag on a card filters by it; clicking again clears.
  list.addEventListener('click', function (event) {
    var tag = event.target.closest('[data-discipline]');
    if (!tag) return;
    event.preventDefault();
    discipline.value = discipline.value === tag.dataset.discipline ? '' : tag.dataset.discipline;
    apply();
    form.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  });
})();
