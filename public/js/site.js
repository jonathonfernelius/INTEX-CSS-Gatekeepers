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
  // Hero photo drifts slower than the page and zooms in slightly as it leaves.
  var heroSection = document.querySelector('.hero');
  var heroMedia = heroSection && !reduceMotion ? heroSection.querySelector('.hero-media') : null;
  var ticking = false;

  var onScroll = function () {
    var y = window.scrollY;
    var max = document.documentElement.scrollHeight - window.innerHeight;
    if (heroMedia) {
      var heroHeight = heroSection.offsetHeight;
      if (y <= heroHeight) {
        var heroPart = Math.max(0, y / heroHeight);
        heroMedia.style.transform = 'translate3d(0,' + (y * 0.4).toFixed(1) + 'px,0) scale(' + (1 + heroPart * 0.08).toFixed(4) + ')';
      }
    }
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
    var closeButton = panel.querySelector('.donate-close');
    var customOption = panel.querySelector('input[name="amount"][value="custom"]');
    var customField = panel.querySelector('[data-donate-custom-field]');
    var customInput = panel.querySelector('[data-donate-custom-amount]');
    var hideTimeout;
    var focusables = function () {
      return panel.querySelectorAll('button:not([disabled]), a[href], input[name="amount"]:checked, input[data-donate-custom-amount]:not([disabled])');
    };
    var updateCustomAmount = function () {
      var isCustom = customOption && customOption.checked;
      if (customField) customField.hidden = !isCustom;
      if (customInput) {
        customInput.disabled = !isCustom;
        customInput.required = isCustom;
      }
    };
    var updateLink = function () {
      var chosen = panel.querySelector('input[name="amount"]:checked');
      if (!link || !chosen) return;

      var amount = chosen.value;
      if (chosen.value === 'custom') {
        var customAmount = customInput.valueAsNumber;
        if (!customInput.value || !Number.isFinite(customAmount) || !customInput.validity.valid) {
          link.removeAttribute('href');
          link.setAttribute('aria-disabled', 'true');
          return;
        }
        amount = customAmount.toFixed(2);
      }

      link.href = link.dataset.base + '?amount=' + encodeURIComponent(amount);
      link.removeAttribute('aria-disabled');
    };

    var openPanel = function (trigger) {
      opener = trigger;
      window.clearTimeout(hideTimeout);
      panel.inert = false;
      panel.hidden = false;
      backdrop.hidden = false;
      updateLink();
      window.requestAnimationFrame(function () {
        if (panel.inert) return;
        root.classList.add('donate-open');
        closeButton.focus();
      });
      document.addEventListener('keydown', onKey);
    };
    var closePanel = function () {
      panel.inert = true;
      root.classList.remove('donate-open');
      document.removeEventListener('keydown', onKey);
      hideTimeout = window.setTimeout(function () { panel.hidden = true; backdrop.hidden = true; }, reduceMotion ? 0 : 500);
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
      input.addEventListener('change', function () {
        updateCustomAmount();
        updateLink();
      });
    });
    if (customInput) customInput.addEventListener('input', updateLink);
    if (link) link.addEventListener('click', function (event) {
      if (link.getAttribute('aria-disabled') === 'true') event.preventDefault();
    });
    updateCustomAmount();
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

  // ----- Impact: one mark per person or station, lit in random order -----
  // All rows start together when the first one comes into view and fill at
  // the same steady pace (linear, same duration), so they finish together.
  var IMPACT_MS = 1000;
  var impactRows = document.querySelectorAll('[data-impact]');
  if (impactRows.length && !reduceMotion && 'IntersectionObserver' in window) {
    var shuffle = function (list) {
      for (var i = list.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var swap = list[i]; list[i] = list[j]; list[j] = swap;
      }
      return list;
    };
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

      var order = shuffle(Array.from(row.querySelectorAll('.marks use')));
      var total = Number(number.dataset.count) || order.length;
      var start = null;
      var lit = 0;
      function step(now) {
        if (start === null) start = now;
        var progress = Math.min(1, (now - start) / IMPACT_MS);
        var target = Math.round(progress * order.length);
        while (lit < target) order[lit++].classList.add('on');
        // The number counts people, which can differ from the mark count.
        number.textContent = progress < 1 ? String(Math.round(progress * total)) : finalText;
        if (progress < 1) window.requestAnimationFrame(step);
      }
      window.requestAnimationFrame(step);
    };
    var impactObserver = new IntersectionObserver(function (entries) {
      if (!entries.some(function (entry) { return entry.isIntersecting; })) return;
      impactRows.forEach(function (row) {
        if (row.classList.contains('is-counting') && !row.hasAttribute('data-filled')) fillRow(row, false);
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
      fitBoundsOptions: { padding: 30 },
      attributionControl: { compact: true },
      cooperativeGestures: true,
      dragRotate: false,
      pitchWithRotate: false
    });

    map.touchZoomRotate.disableRotation();

    map.addControl(
      new maplibregl.NavigationControl({
        showCompass: false
      }),
      'top-right'
    );

    var locations = [
      {
        name: 'Honiara',
        coordinates: HONIARA,
        description: 'The capital city of the Solomon Islands and the base of the SR&C team.'
      },
      {
        name: 'Guadalcanal',
        coordinates: [160.23, -9.59],
        description: 'The largest island in the country and home to the capital city, Honiara.'
      },
      {
        name: 'Malaita',
        coordinates: [160.97, -8.98],
        description: 'A major island east of Guadalcanal, with coastal and inland communities.'
      },
      {
        name: 'New Georgia',
        coordinates: [157.48, -8.28],
        description: 'A major island in Western Province, surrounded by smaller islands and lagoons.'
      },
      {
        name: 'Choiseul',
        coordinates: [156.96, -7.00],
        description: 'A mountainous island in the northwestern Solomon Islands.'
      },
      {
        name: 'Santa Isabel',
        coordinates: [159.03, -8.02],
        description: 'A long island located north of Guadalcanal.'
      },
      {
        name: 'Makira',
        coordinates: [161.85, -10.45],
        description: 'One of the six major islands, located southeast of Guadalcanal.'
      }
    ];

    var markers = [];
    var activePopup = null;

    var titleEl = document.querySelector('[data-map-title]');

    var descriptionEl = document.querySelector(
      '[data-map-description]'
    );

    var statusEl = document.querySelector('[data-map-status]');

    var layerButtons = document.querySelectorAll(
      '[data-map-layer]'
    );


    function updateDescription(title, description) {
      if (titleEl) {
        titleEl.textContent = title;
      }

      if (descriptionEl) {
        descriptionEl.textContent = description;
      }
    }


    function clearMarkers() {
      markers.forEach(function (marker) {
        marker.remove();
      });

      markers = [];

      if (activePopup) {
        activePopup.remove();
        activePopup = null;
      }
    }


    function addLocationMarker(location, isPresence) {

      var markerButton = document.createElement('button');

      markerButton.type = 'button';

      markerButton.className = isPresence
        ? 'island-marker island-marker-presence'
        : 'island-marker';

      markerButton.setAttribute(
        'aria-label',
        'Learn about ' + location.name
      );

      markerButton.title = location.name;

      markerButton.textContent = isPresence ? 'SR' : '';

      var marker = new maplibregl.Marker({
        element: markerButton
      })
        .setLngLat(location.coordinates)
        .addTo(map);

      markerButton.addEventListener('click', function () {

        updateDescription(
          location.name,
          location.description
        );

        if (activePopup) {
          activePopup.remove();
        }

        activePopup = new maplibregl.Popup({
          offset: 18,
          closeButton: true
        })
          .setLngLat(location.coordinates)
          .setText(location.name)
          .addTo(map);

      });

      markers.push(marker);
    }


    function showExploreLayer() {

      clearMarkers();

      locations.forEach(function (location) {
        addLocationMarker(location, false);
      });

      map.fitBounds(COUNTRY, {
        padding: 30,
        duration: reduceMotion ? 0 : 1000
      });

      updateDescription(
        'Discover the country',
        'Explore the major islands that make up the Solomon Islands. Select a marker to learn more about each location.'
      );

      if (statusEl) {
        statusEl.textContent =
          'These markers show geographic locations, not SR&C project sites.';
      }
    }


    function showPresenceLayer() {

      clearMarkers();

      var headquarters = {
        name: 'SR&C — Honiara',
        coordinates: HONIARA,
        description: 'Solomon Rise & Care Association is based in Honiara, where the local team coordinates its charitable work.'
      };

      addLocationMarker(headquarters, true);

      map.flyTo({
        center: HONIARA,
        zoom: 9,
        duration: reduceMotion ? 0 : 1400
      });

      updateDescription(
        headquarters.name,
        headquarters.description
      );

      if (statusEl) {
        statusEl.textContent =
          'Office: Unit F, ACE Compound, Kukum Highway, Honiara. Marker shows the approximate city location.';
      }
    }


    function setLayer(layer) {

      layerButtons.forEach(function (button) {

        var selected = button.dataset.mapLayer === layer;

        button.classList.toggle('is-active', selected);

        button.setAttribute(
          'aria-pressed',
          String(selected)
        );

      });

      if (layer === 'presence') {
        showPresenceLayer();
      } else {
        showExploreLayer();
      }
    }


    map.on('load', function () {

      brandMap(map);

      mapEl.classList.add('is-live');

      layerButtons.forEach(function (button) {

        button.disabled = false;

        button.addEventListener('click', function () {
          setLayer(button.dataset.mapLayer);
        });

      });

      setLayer('explore');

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

  // ----- Our model: pilot drawings loop while they're on screen -----
  var pilotList = document.querySelector('[data-pilots]');
  if (pilotList && !reduceMotion && 'IntersectionObserver' in window) {
    var pilotObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        entry.target.classList.toggle('is-playing', entry.isIntersecting);
      });
    }, { threshold: 0.4 });
    Array.prototype.forEach.call(pilotList.children, function (item) { pilotObserver.observe(item); });
  }

  // ----- Homepage island graphic -----
  document.querySelectorAll('[data-islands]').forEach(function (wrap) {
    var tip = wrap.querySelector('[data-islands-tip]');
    var islands = wrap.querySelectorAll('[data-island]');
    var active = null;

    if (!reduceMotion && 'IntersectionObserver' in window) {
      wrap.classList.add('is-waiting');
      var riseObserver = new IntersectionObserver(function (entries) {
        if (!entries[0].isIntersecting) return;
        wrap.classList.remove('is-waiting');
        wrap.classList.add('is-risen');
        riseObserver.disconnect();
      }, { threshold: 0.35 });
      riseObserver.observe(wrap);
    }

    function show(island) {
      if (active) active.classList.remove('is-active');
      active = island;
      island.classList.add('is-active');
      var name = document.createElement('strong');
      name.textContent = island.dataset.island;
      var province = document.createElement('span');
      province.textContent = island.dataset.province;
      tip.replaceChildren(name, province);
      if (island.dataset.note) {
        var note = document.createElement('span');
        note.className = 'islands-tip-note';
        note.textContent = island.dataset.note;
        tip.append(note);
      }

      var box = island.getBoundingClientRect();
      var frame = wrap.getBoundingClientRect();
      tip.hidden = false;
      var half = tip.offsetWidth / 2;
      var x = Math.min(Math.max(box.left + box.width / 2 - frame.left, half), frame.width - half);
      var below = box.top - tip.offsetHeight - 12 < 80;
      tip.classList.toggle('is-below', below);
      tip.style.left = x + 'px';
      tip.style.top = (below ? box.bottom : box.top) - frame.top + 'px';
    }

    function hide() {
      if (active) active.classList.remove('is-active');
      active = null;
      tip.hidden = true;
    }

    islands.forEach(function (island) {
      island.addEventListener('pointerenter', function (event) { if (event.pointerType === 'mouse') show(island); });
      island.addEventListener('pointerleave', function (event) { if (event.pointerType === 'mouse') hide(); });
      island.addEventListener('click', function () { show(island); });
      island.addEventListener('focus', function () { show(island); });
      island.addEventListener('blur', hide);
    });
    document.addEventListener('click', function (event) { if (active && !wrap.contains(event.target)) hide(); });
    document.addEventListener('keydown', function (event) { if (event.key === 'Escape' && active) hide(); });
  });
})();

// ----- Site-wide scroll motion -----
// Content blocks below the fold fade and rise into place as they scroll into
// view; blocks that share a row come in one after another. Heroes, anything
// already on screen at load, and parts with their own motion are left alone.
(function () {
  'use strict';

  if (!('IntersectionObserver' in window)) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var main = document.querySelector('main');
  if (!main) return;

  var blocks = 'h2, h3, h4, p, figure, blockquote, img, picture, table, form, details, ' +
    '[class*="card"], ul > li, ol > li, .btn, .share-strip';
  var skip = '[class*="hero"], .work-top, [data-reveal], [data-islands], [data-impact], ' +
    '.pillar-meaning, nav, dialog, [hidden], [aria-hidden="true"], label, .pillar-ghari';

  var heroes = Array.prototype.filter.call(main.children, function (el, i) {
    return i === 0 || /hero/.test(el.className);
  });
  var fold = window.innerHeight;
  var tagged = [];
  var lastParent = null;
  var step = 0;

  main.querySelectorAll(blocks).forEach(function (el) {
    if (el.closest(skip) || el.closest('[data-auto-reveal]')) return;
    if (heroes.some(function (hero) { return hero.contains(el); })) return;
    var style = getComputedStyle(el);
    if (style.position === 'fixed' || style.position === 'sticky' || style.display === 'none' || style.animationName !== 'none') return;
    var box = el.getBoundingClientRect();
    if (!box.width || box.top < fold) return;

    step = el.parentElement === lastParent ? Math.min(step + 1, 5) : 0;
    lastParent = el.parentElement;
    el.setAttribute('data-auto-reveal', /^(IMG|PICTURE|FIGURE)$/.test(el.tagName) ? 'image' : '');
    if (step) el.style.setProperty('--reveal-delay', step * 80 + 'ms');
    tagged.push(el);
  });

  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      // Reveal on entering view, or if it was skipped past (a fast jump).
      if (!entry.isIntersecting && entry.boundingClientRect.top > 0) return;
      var el = entry.target;
      el.classList.add('is-revealed');
      observer.unobserve(el);
      // Once settled, hand the element back to its own styles (hover
      // transitions on buttons and cards).
      var wait = (parseFloat(el.style.getPropertyValue('--reveal-delay')) || 0) + 900;
      setTimeout(function () {
        el.removeAttribute('data-auto-reveal');
        el.classList.remove('is-revealed');
        el.style.removeProperty('--reveal-delay');
      }, wait);
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.1 });
  tagged.forEach(function (el) { observer.observe(el); });
})();
