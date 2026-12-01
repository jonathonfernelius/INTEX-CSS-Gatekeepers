// Page interactions and motion.
//
// Decision: plain JavaScript with no libraries. Every feature is an
// enhancement: without this file the page still shows all of its content.
// Visitors who ask for reduced motion get the same content without motion.
(function () {
  'use strict';

  var root = document.documentElement;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ----- Logo intro: draw, wave, then glide into place in the hero -----
  // The drawing itself is CSS (site.css, "Intro"). This part starts the
  // wave, then moves the logo from the centre of the screen to its place.
  var heroLogo = document.querySelector('[data-hero-logo]');
  if (heroLogo && root.classList.contains('has-intro')) {
    var wave = heroLogo.querySelector('[data-wave]');
    var land = heroLogo.querySelector('.intro-land');
    var landed = false;
    var interruptEvents = ['pointerdown', 'keydown', 'wheel', 'scroll', 'orientationchange'];
    var introTimeout;

    var glide = function (duration) {
      if (landed) return;
      landed = true;
      window.clearTimeout(introTimeout);
      interruptEvents.forEach(function (type) {
        window.removeEventListener(type, skip, true);
      });

      var from = heroLogo.style.transform;
      heroLogo.style.transform = '';
      if (!duration) {
        root.classList.remove('has-intro');
        if (wave && wave.endElement) {
          try { wave.endElement(); } catch (e) {}
        }
        return;
      }

      root.classList.add('intro-landed');
      if (from && heroLogo.animate) {
        heroLogo.animate([{ transform: from }, { transform: 'none' }], {
          duration: duration, easing: 'cubic-bezier(0.65, 0, 0.25, 1)',
        });
      }
    };

    var skip = function () { glide(0); };
    interruptEvents.forEach(function (type) {
      window.addEventListener(type, skip, { capture: true, passive: true });
    });

    var finish = function () { glide(480); };
    if (land && wave && typeof wave.beginElement === 'function') {
      land.addEventListener('animationend', function () {
        if (!landed) wave.beginElement();
      }, { once: true });
      wave.addEventListener('endEvent', finish, { once: true });
    }
    introTimeout = window.setTimeout(finish, 2200);
  }

  // ----- Header and reading progress -----
  var header = document.querySelector('[data-header]');
  var progressBar = document.querySelector('[data-progress]');
  var ticking = false;

  var onScroll = function () {
    var y = window.scrollY;
    var max = document.documentElement.scrollHeight - window.innerHeight;
    if (header && header.classList.contains('over-hero')) {
      header.classList.toggle('is-solid', y > 40);
    }
    if (progressBar) progressBar.style.setProperty('--progress', max > 0 ? (y / max).toFixed(4) : 0);
    ticking = false;
  };
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; window.requestAnimationFrame(onScroll); }
  }, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();

  // ----- Donate panel: an accessible slide-out dialog -----
  var panel = document.getElementById('donate-panel');
  var backdrop = document.querySelector('.donate-backdrop');
  var opener = null;

  if (panel) {
    var link = panel.querySelector('[data-donate-link]');
    var focusables = function () {
      return Array.prototype.slice.call(panel.querySelectorAll('button, a[href], input'));
    };
    var updateLink = function () {
      var chosen = panel.querySelector('input[name="amount"]:checked');
      if (link && chosen) link.href = link.dataset.base + '?amount=' + chosen.value;
    };

    var openPanel = function (trigger) {
      opener = trigger;
      panel.hidden = false;
      backdrop.hidden = false;
      updateLink();
      window.requestAnimationFrame(function () {
        root.classList.add('donate-open');
        panel.querySelector('.donate-close').focus();
      });
      document.addEventListener('keydown', onKey);
    };
    var closePanel = function () {
      root.classList.remove('donate-open');
      document.removeEventListener('keydown', onKey);
      window.setTimeout(function () { panel.hidden = true; backdrop.hidden = true; }, reduceMotion ? 0 : 500);
      if (opener) opener.focus();
    };
    // Esc closes; Tab stays inside the panel while it is open.
    var onKey = function (e) {
      if (e.key === 'Escape') { closePanel(); return; }
      if (e.key !== 'Tab') return;
      var items = focusables();
      var first = items[0];
      var last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };

    document.querySelectorAll('[data-donate-open]').forEach(function (btn) {
      btn.addEventListener('click', function () { openPanel(btn); });
    });
    document.querySelectorAll('[data-donate-close]').forEach(function (el) {
      el.addEventListener('click', closePanel);
    });
    panel.querySelectorAll('input[name="amount"]').forEach(function (input) {
      input.addEventListener('change', updateLink);
    });
  }

  // ----- "I'm a..." picker: accessible tabs (arrow keys, Home and End) -----
  document.querySelectorAll('[data-paths]').forEach(function (group) {
    var tabs = Array.prototype.slice.call(group.querySelectorAll('[role="tab"]'));
    var select = function (tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute('aria-controls')).classList.toggle('is-active', on);
      });
      if (focus) tab.focus();
    };
    tabs.forEach(function (tab, i) {
      tab.addEventListener('click', function () { select(tab); });
      tab.addEventListener('keydown', function (e) {
        var next = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = tabs[(i + 1) % tabs.length];
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = tabs[(i - 1 + tabs.length) % tabs.length];
        if (e.key === 'Home') next = tabs[0];
        if (e.key === 'End') next = tabs[tabs.length - 1];
        if (next) { e.preventDefault(); select(next, true); }
      });
    });
  });

  // ----- Impact: one mark per person or station, lit in loosely shuffled reading order -----
  var impactRows = document.querySelectorAll('[data-impact]');
  if (impactRows.length && !reduceMotion && 'IntersectionObserver' in window) {
    var fillRow = function (row, instant) {
      impactObserver.unobserve(row);
      row.setAttribute('data-filled', '');

      var number = row.querySelector('[data-count]');
      var finalText = number.dataset.final;
      if (instant) {
        row.classList.remove('is-counting');
        number.textContent = finalText;
        return;
      }

      var order = Array.from(row.querySelectorAll('.marks use'), function (mark, index) {
        return { mark: mark, at: index + Math.random() * 60 };
      }).sort(function (a, b) { return a.at - b.at; });
      var start = null;
      var lit = 0;
      function step(now) {
        if (start === null) start = now;
        var progress = Math.min(1, (now - start) / 1600);
        var eased = 1 - Math.pow(1 - progress, 2);
        var target = Math.round(eased * order.length);
        while (lit < target) order[lit++].mark.classList.add('on');
        number.textContent = progress < 1 ? String(target) : finalText;
        if (progress < 1) window.requestAnimationFrame(step);
      }
      window.requestAnimationFrame(step);
    };
    var impactObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting && !entry.target.hasAttribute('data-filled')) fillRow(entry.target, false);
      });
    }, { rootMargin: '0px 0px -15% 0px', threshold: 0.35 });

    impactRows.forEach(function (row) {
      var number = row.querySelector('[data-count]');
      number.dataset.final = number.textContent;
      if (row.getBoundingClientRect().bottom <= 0) return;
      number.textContent = '0';
      row.classList.add('is-counting');
      impactObserver.observe(row);
    });
    window.addEventListener('scroll', function () {
      impactRows.forEach(function (row) {
        if (row.classList.contains('is-counting') && !row.hasAttribute('data-filled') && row.getBoundingClientRect().bottom <= 0) {
          fillRow(row, true);
        }
      });
    }, { passive: true });
  }

  // ----- Where we work: live map -----
  // MapLibre with free OpenFreeMap tiles. The library loads only when the map
  // is close to the screen; until then (or if it fails) the drawn map shows.
  // It starts on the whole country, then flies in to Honiara once in view.
  var mapEl = document.querySelector('[data-map]');
  var HONIARA = [159.9729, -9.4456];
  var COUNTRY = [[155.4, -12.4], [167.4, -6.2]];
  function loadMapLibrary(done) {
    var css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/vendor/maplibre/maplibre-gl.css';
    document.head.appendChild(css);
    var script = document.createElement('script');
    script.src = '/vendor/maplibre/maplibre-gl.js';
    script.onload = done;
    document.head.appendChild(script);
  }
  function brandMap(map) {
    // Recolour the base map to the Sunrise palette.
    map.getStyle().layers.forEach(function (layer) {
      try {
        if (layer.type === 'background') map.setPaintProperty(layer.id, 'background-color', '#f5f2ec');
        else if (layer.type === 'fill' && /water|ocean/.test(layer.id)) map.setPaintProperty(layer.id, 'fill-color', '#cddbe8');
        else if (layer.type === 'fill' && /park|wood|forest|grass|landcover/.test(layer.id)) map.setPaintProperty(layer.id, 'fill-color', '#e8ece0');
        else if (layer.type === 'line' && /water|river/.test(layer.id)) map.setPaintProperty(layer.id, 'line-color', '#cddbe8');
        else if (layer.type === 'line' && /boundary/.test(layer.id)) map.setPaintProperty(layer.id, 'line-color', '#b9c3cf');
        else if (layer.type === 'symbol' && layer.paint && 'text-color' in layer.paint) {
          map.setPaintProperty(layer.id, 'text-color', /water|ocean|sea/.test(layer.id) ? '#6f88a3' : '#4a5565');
        }
      } catch (e) { /* a layer without that property: leave it */ }
    });
  }
  function startMap() {
    if (!window.maplibregl) return;
    var map = new maplibregl.Map({
      container: mapEl,
      style: 'https://tiles.openfreemap.org/styles/positron',
      bounds: COUNTRY,
      fitBoundsOptions: { padding: 20 },
      attributionControl: { compact: true },
      cooperativeGestures: true,
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

    // MapLibre positions the outer element; the sun and its rays sit inside it.
    var narrow = mapEl.clientWidth < 520;
    var marker = document.createElement('div');
    var pin = document.createElement('div');
    pin.className = 'map-pin';
    pin.innerHTML = '<span class="map-pin-ray"></span><span class="map-pin-ray"></span><span class="map-pin-sun"></span>';
    marker.appendChild(pin);
    var popup = new maplibregl.Popup({ offset: 18, closeButton: false, anchor: narrow ? 'bottom' : 'left' })
      .setHTML('<p class="map-label">Honiara, Guadalcanal<span>Our team’s base</span></p>');

    var flown = false;
    function flyIn() {
      if (flown) return;
      flown = true;
      map.flyTo({ center: HONIARA, zoom: narrow ? 7.8 : 8.6, duration: reduceMotion ? 0 : 3200, curve: 1.3, essential: true });
      map.once('moveend', function () {
        new maplibregl.Marker({ element: marker }).setLngLat(HONIARA).setPopup(popup).addTo(map);
        pin.classList.add('is-dropped');
        window.setTimeout(function () { popup.setLngLat(HONIARA).addTo(map); }, reduceMotion ? 0 : 500);
      });
    }
    map.on('load', function () {
      brandMap(map);
      mapEl.classList.add('is-live');
      // Keep the map credits folded into the small (i) button.
      var credits = mapEl.querySelector('.maplibregl-ctrl-attrib');
      if (credits) credits.classList.remove('maplibregl-compact-show');
      if ('IntersectionObserver' in window) {
        var inView = new IntersectionObserver(function (entries) {
          if (entries[0].isIntersecting) { inView.disconnect(); window.setTimeout(flyIn, 400); }
        }, { threshold: 0.6 });
        inView.observe(mapEl);
      } else {
        flyIn();
      }
    });
  }
  if (mapEl) {
    if ('IntersectionObserver' in window) {
      var nearMap = new IntersectionObserver(function (entries) {
        if (!entries[0].isIntersecting) return;
        nearMap.disconnect();
        loadMapLibrary(startMap);
      }, { rootMargin: '600px 0px' });
      nearMap.observe(mapEl);
    } else {
      loadMapLibrary(startMap);
    }
  }

  // ----- Reveal on scroll -----
  var revealables = document.querySelectorAll('[data-reveal]');
  if ('IntersectionObserver' in window) {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.15 });
    revealables.forEach(function (el) { observer.observe(el); });
    var modelSteps = document.querySelector('[data-model-steps]');
    if (modelSteps && !reduceMotion) {
      modelSteps.classList.add('steps-motion');
      observer.observe(modelSteps);
    }
  } else {
    revealables.forEach(function (el) { el.classList.add('is-visible'); });
  }
})();
