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
  var feedback = document.querySelector('[data-copy-feedback]');
  if (!copyButton || !feedback) return;

  var websiteUrl = 'https://solomonrise.org/';

  function showResult(message) {
    feedback.textContent = message;
  }

  copyButton.addEventListener('click', function () {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(websiteUrl)
        .then(function () { showResult('Website link copied.'); })
        .catch(function () { showResult('Copy was not available. You can share https://solomonrise.org/'); });
      return;
    }

    var temporaryInput = document.createElement('textarea');
    temporaryInput.value = websiteUrl;
    temporaryInput.setAttribute('readonly', '');
    temporaryInput.style.position = 'fixed';
    temporaryInput.style.opacity = '0';
    document.body.appendChild(temporaryInput);
    temporaryInput.select();

    try {
      var copied = document.execCommand('copy');
      showResult(copied ? 'Website link copied.' : 'Copy was not available. You can share https://solomonrise.org/');
    } catch (error) {
      showResult('Copy was not available. You can share https://solomonrise.org/');
    }

    document.body.removeChild(temporaryInput);
  });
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
