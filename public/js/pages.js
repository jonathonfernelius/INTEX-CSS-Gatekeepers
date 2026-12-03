// Small progressive enhancements for the public pages.
(function () {
  'use strict';

  var menuButton = document.querySelector('[data-menu-toggle]');
  var menu = document.querySelector('[data-site-nav]');

  if (!menuButton || !menu) return;

  function closeMenu() {
    menu.classList.remove('is-open');
    menuButton.setAttribute('aria-expanded', 'false');
  }

  menuButton.addEventListener('click', function () {
    var isOpen = menuButton.getAttribute('aria-expanded') === 'true';
    menuButton.setAttribute('aria-expanded', String(!isOpen));
    menu.classList.toggle('is-open', !isOpen);
  });

  menu.querySelectorAll('a').forEach(function (link) {
    link.addEventListener('click', closeMenu);
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeMenu();
  });

  document.addEventListener('click', function (event) {
    if (!menu.contains(event.target) && !menuButton.contains(event.target)) closeMenu();
  });
})();

(function () {
  'use strict';

  var copyButton = document.querySelector('[data-copy-site]');
  var instagramButton = document.querySelector('[data-share-instagram]');
  var feedback = document.querySelector('[data-copy-feedback]');
  if (!feedback) return;

  var websiteUrl = 'https://solomonrise.org/';
  var shareText = 'Learn about Solomon Rise & Care';
  var fallback = 'Copy was not available. You can share https://solomonrise.org/';

  function showResult(message) {
    feedback.textContent = message;
  }

  // Copies the website link; resolves true when it worked.
  function copyLink() {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(websiteUrl).then(function () { return true; }, function () { return false; });
    }
    var temporaryInput = document.createElement('textarea');
    temporaryInput.value = websiteUrl;
    temporaryInput.setAttribute('readonly', '');
    temporaryInput.style.position = 'fixed';
    temporaryInput.style.opacity = '0';
    document.body.appendChild(temporaryInput);
    temporaryInput.select();
    var copied = false;
    try { copied = document.execCommand('copy'); } catch (error) { copied = false; }
    document.body.removeChild(temporaryInput);
    return Promise.resolve(copied);
  }

  if (copyButton) {
    copyButton.addEventListener('click', function () {
      copyLink().then(function (ok) { showResult(ok ? 'Website link copied.' : fallback); });
    });
  }

  // Instagram has no web share link, so the button is a plain link to
  // instagram.com (on a phone that opens the Instagram app) and copies the
  // website link on the way, ready to paste into a story or message.
  if (instagramButton) {
    instagramButton.addEventListener('click', function () {
      copyLink().then(function (ok) {
        showResult(ok ? 'Link copied. Paste it in Instagram.' : fallback);
      });
    });
  }
})();

(function () {
  'use strict';

  var comparison = document.querySelector('[data-photo-compare]');
  if (!comparison) return;

  var photos = comparison.querySelector('.before-after-grid');
  var slider = comparison.querySelector('.before-after-range');
  var divider = comparison.querySelector('.before-after-divider');
  var hint = comparison.querySelector('.before-after-hint');

  function showSplit() {
    var before = slider.valueAsNumber;
    photos.style.setProperty('--split', before + '%');
    slider.setAttribute('aria-valuetext', before + '% before, ' + (100 - before) + '% after');
  }

  function updateSplit() {
    hint.hidden = true;
    showSplit();
  }

  slider.addEventListener('input', updateSplit);

  // Use the photo surface for pointer dragging and keep the native slider
  // for arrow keys and assistive technology.
  if (window.PointerEvent && photos.setPointerCapture) {
    var drag = null;
    var dragThreshold = 6;

    function moveSplit(clientX) {
      var bounds = photos.getBoundingClientRect();
      slider.valueAsNumber = Math.round(100 * (clientX - bounds.left) / bounds.width);
      updateSplit();
    }

    function stopDrag(event) {
      if (drag && event.pointerId === drag.id) drag = null;
    }

    photos.classList.add('has-pointer-drag');
    photos.addEventListener('pointerdown', function (event) {
      if (!event.isPrimary || event.button !== 0 || drag) return;

      var isTouch = event.pointerType === 'touch';
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moving: !isTouch };
      photos.setPointerCapture(event.pointerId);
      if (!isTouch) {
        event.preventDefault();
        slider.focus({ preventScroll: true });
        moveSplit(event.clientX);
      }
    });

    photos.addEventListener('pointermove', function (event) {
      if (!drag || event.pointerId !== drag.id) return;

      if (!drag.moving) {
        var horizontal = Math.abs(event.clientX - drag.x);
        var vertical = Math.abs(event.clientY - drag.y);
        if (horizontal < dragThreshold || horizontal <= vertical) return;
        drag.moving = true;
      }
      moveSplit(event.clientX);
    });

    photos.addEventListener('pointerup', function (event) {
      if (!drag || event.pointerId !== drag.id) return;

      // Commit a tap on release so a vertical swipe can scroll the page.
      if (drag.moving || Math.abs(event.clientY - drag.y) < dragThreshold) {
        moveSplit(event.clientX);
      }
      stopDrag(event);
    });
    photos.addEventListener('pointercancel', stopDrag);
    photos.addEventListener('lostpointercapture', stopDrag);
  }

  showSplit();
  comparison.classList.add('is-comparison');
  slider.hidden = false;
  divider.hidden = false;
  hint.hidden = false;
})();

// Ghari words on touch screens: a second tap on the word, or a tap anywhere
// else, closes its meaning again.
(function () {
  'use strict';

  var words = document.querySelectorAll('.pillar-ghari');
  if (!words.length || !window.matchMedia('(hover: none)').matches) return;

  var wasOpen = null;
  words.forEach(function (word) {
    word.addEventListener('pointerdown', function () {
      wasOpen = document.activeElement === word ? word : null;
    });
    word.addEventListener('click', function () {
      if (wasOpen === word) word.blur();
      wasOpen = null;
    });
  });

  document.addEventListener('click', function (event) {
    var open = document.activeElement;
    if (open && open.classList && open.classList.contains('pillar-ghari') && !open.contains(event.target)) open.blur();
  });
})();


// Solomon Islands - interactive Pijin flashcards

(function () {
  'use strict';

  const cards = document.querySelectorAll('.island-pijin-phrase');

  cards.forEach(function (card) {

    let pinned = false;
    let hovering = false;
    let suppressHover = false;

    function updateCard() {
      const revealed = pinned || (hovering && !suppressHover);

      card.classList.toggle('is-revealed', revealed);
      card.setAttribute('aria-pressed', String(revealed));
    }

    card.addEventListener('pointerenter', function (event) {
      if (event.pointerType === 'mouse') {
        hovering = true;
        suppressHover = false;
        updateCard();
      }
    });

    card.addEventListener('pointerleave', function () {
      hovering = false;
      suppressHover = false;
      updateCard();
    });

    card.addEventListener('click', function () {
      pinned = !pinned;
      suppressHover = !pinned;
      updateCard();
    });

  });

})();