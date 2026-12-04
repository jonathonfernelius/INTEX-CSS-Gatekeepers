// Impact map tour on Our work (views/partials/impact-map.ejs).
//
// The map is plain SVG, so there is nothing to load and no map key. This
// script animates the SVG viewBox: it flies from the whole country to each
// place (pulling back a little on long hops), shows that place's card, and
// keeps pins the same size on screen at every zoom. The map opens on all the
// islands; the tour plays only when the visitor starts it, and any other
// click on the map or its buttons stops it.
(function () {
  'use strict';

  var section = document.querySelector('[data-impact-map]');
  if (!section) return;
  var svg = section.querySelector('[data-imap-svg]');
  var cards = Array.prototype.slice.call(section.querySelectorAll('[data-place]'));
  if (!svg || !cards.length) return;

  var stage = section.querySelector('.imap-stage');
  var panel = section.querySelector('.imap-panel');
  var pins = {};
  Array.prototype.forEach.call(svg.querySelectorAll('[data-pin]'), function (pin) {
    pins[pin.getAttribute('data-pin')] = pin;
  });
  var scalers = svg.querySelectorAll('.imap-pin-scale, .imap-fixed'); // stay the same size on screen
  var status = section.querySelector('[data-imap-status]');
  var nav = section.querySelector('[data-imap-nav]');
  var tools = section.querySelector('[data-imap-tools]');
  var startBtn = section.querySelector('[data-imap-start]');
  var playBtn = section.querySelector('[data-imap-play]');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  var base = svg.viewBox.baseVal;
  var MAP_W = base.width;
  var MAP_H = base.height;
  var ZOOM = 4.2;            // how far in a place view goes, relative to home
  var HOLD = 6500;           // ms each place stays up while the tour plays

  var places = cards.map(function (card) {
    var id = card.getAttribute('data-place');
    var pin = pins[id];
    var m = pin && /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(pin.getAttribute('transform'));
    return { id: id, card: card, pin: pin, x: m ? +m[1] : MAP_W / 2, y: m ? +m[2] : MAP_H / 2,
      name: (card.querySelector('h3') || card).textContent.trim() };
  });

  var active = -1;          // -1 is the whole-country view
  var view = null;          // { cx, cy, s }: map point at the clear area's centre, px per map unit
  var frame = 0;
  var playing = false;
  var inView = false;
  var timer = 0;

  section.classList.add('is-ready');
  if (nav) nav.hidden = false;
  if (tools) tools.hidden = false;
  if (startBtn) startBtn.hidden = false;

  // The part of the map not covered by the floating card.
  function layout() {
    var box = stage.getBoundingClientRect();
    var left = 0;
    if (getComputedStyle(panel).position === 'absolute') {
      left = Math.min(box.width * 0.6, panel.getBoundingClientRect().right - box.left + 12);
    }
    return { w: box.width, h: box.height, left: left, vw: box.width - left };
  }

  // The islands sit inside this part of the drawing; the rest is open sea.
  var LAND = { x: 8, y: 108, w: 988, h: 444 };
  function homeView(l) {
    return { cx: LAND.x + LAND.w / 2, cy: LAND.y + LAND.h / 2, s: Math.min(l.vw / LAND.w, l.h / LAND.h) * 0.96 };
  }

  function targetView() {
    var l = layout();
    var home = homeView(l);
    if (active < 0) return home;
    return { cx: places[active].x, cy: places[active].y, s: Math.min(home.s * ZOOM, l.vw / 150) };
  }

  function draw(v) {
    var l = layout();
    if (!l.w || !l.h) return;
    var x = v.cx - (l.left + l.vw / 2) / v.s;
    var y = v.cy - (l.h / 2) / v.s;
    svg.setAttribute('viewBox', [x, y, l.w / v.s, l.h / v.s].map(function (n) { return n.toFixed(2); }).join(' '));
    var k = 'scale(' + (1 / v.s).toFixed(4) + ')';
    for (var i = 0; i < scalers.length; i += 1) {
      var t = scalers[i].getAttribute('data-base');
      if (t === null) { t = scalers[i].getAttribute('transform') || ''; scalers[i].setAttribute('data-base', t); }
      scalers[i].setAttribute('transform', k + (t ? ' ' + t : ''));
    }
    section.classList.toggle('is-zoomed', v.s > homeView(l).s * 1.6);
    view = v;
  }

  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  function flyTo(to) {
    cancelAnimationFrame(frame);
    var from = view;
    if (!from || reduce.matches) { draw(to); return; }
    var dist = Math.hypot(to.cx - from.cx, to.cy - from.cy);
    // Pull back on long hops so the visitor sees where they are going.
    var bump = Math.min(0.55, (dist * Math.min(from.s, to.s)) / 1400);
    var duration = Math.min(2000, 900 + dist * 2.2);
    var a = Math.log(from.s);
    var b = Math.log(to.s);
    var start = performance.now();
    function step(now) {
      var t = Math.min(1, (now - start) / duration);
      var e = ease(t);
      draw({
        cx: from.cx + (to.cx - from.cx) * e,
        cy: from.cy + (to.cy - from.cy) * e,
        s: Math.exp(a + (b - a) * e) * (1 - bump * Math.sin(Math.PI * t)),
      });
      if (t < 1) frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
  }

  function show(i) {
    active = i;
    places.forEach(function (p, n) {
      var on = n === i;
      p.card.classList.toggle('is-active', on);
      if (p.pin) p.pin.classList.toggle('is-active', on);
    });
    section.classList.toggle('has-active', i >= 0);
    if (i >= 0 && places[i].pin) places[i].pin.parentNode.appendChild(places[i].pin); // draw on top
    if (status) status.textContent = i < 0 ? 'All ' + places.length + ' places' : (i + 1) + ' of ' + places.length + ': ' + places[i].name;
    flyTo(targetView());
  }

  function go(delta) {
    var n = places.length;
    show(active < 0 ? (delta > 0 ? 0 : n - 1) : (active + delta + n) % n);
  }

  // ----- Tour playback -----
  function schedule() {
    clearTimeout(timer);
    if (playing && inView && !document.hidden) timer = setTimeout(function () { go(1); schedule(); }, HOLD);
  }
  function setPlaying(on) {
    playing = on;
    if (playBtn) {
      playBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      playBtn.textContent = on ? 'Pause tour' : 'Play tour';
    }
    schedule();
  }
  function takeOver() {
    setPlaying(false);
  }

  section.querySelector('[data-imap-prev]').addEventListener('click', function () { takeOver(); go(-1); });
  section.querySelector('[data-imap-next]').addEventListener('click', function () { takeOver(); go(1); });
  section.querySelector('[data-imap-reset]').addEventListener('click', function () { takeOver(); show(-1); });
  if (startBtn) startBtn.addEventListener('click', function () { show(0); setPlaying(true); });
  if (playBtn) playBtn.addEventListener('click', function () {
    if (!playing && active < 0) show(0);
    setPlaying(!playing);
  });
  svg.addEventListener('click', function (event) {
    var pin = event.target.closest && event.target.closest('[data-pin]');
    if (!pin) return;
    takeOver();
    var id = pin.getAttribute('data-pin');
    for (var i = 0; i < places.length; i += 1) if (places[i].id === id) show(i);
  });
  panel.addEventListener('keydown', function (event) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    takeOver();
    go(event.key === 'ArrowRight' ? 1 : -1);
  });

  if ('IntersectionObserver' in window) {
    // Pause a playing tour while the map is off screen.
    new IntersectionObserver(function (entries) {
      inView = entries[0].isIntersecting;
      schedule();
    }, { threshold: 0.55 }).observe(stage);
  } else {
    inView = true;
  }
  document.addEventListener('visibilitychange', schedule);

  var resizeFrame = 0;
  window.addEventListener('resize', function () {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(function () { cancelAnimationFrame(frame); draw(targetView()); });
  });

  show(-1);
})();
