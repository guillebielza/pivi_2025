/* ============================================================
   pivi-core.js — utilidades compartidas (sin reglas de negocio)
   ------------------------------------------------------------
   - Tema claro/oscuro (persistente)
   - Celebraciones: confeti, serpentinas, fuegos artificiales y
     sonidos sintetizados (PiviCore.celebrate / celebrateReward / sfx)
   - Toast y formato de puntos
   - Helpers de fecha SOLO para pistas de UI
   - Móvil / app instalada: color de la barra del sistema,
     toques instantáneos (onTap), tablero a la vista al empezar
     y registro del service worker (sw.js)
   Las reglas reales (cuándo puntúa, candados…) viven en
   pivi-api.js / Supabase. Aquí solo presentación.
   ============================================================ */
(function () {
  "use strict";

  /* ---------------- LIMPIEZA: claves basura de versiones anteriores ----------------
     Antes se hacía "localStorage.setItem = function…" para vigilar los
     cambios. Safari (iPhone) y Firefox no lo permiten: en vez de cambiar
     el método GUARDABAN el texto de la función como un dato. Se borran. */
  try {
    ["getItem", "setItem", "removeItem", "clear", "key"].forEach(function (n) {
      var v = Storage.prototype.getItem.call(localStorage, n);
      if (typeof v === "string" && /^\s*(function|\()/.test(v)) Storage.prototype.removeItem.call(localStorage, n);
    });
  } catch (e) { /* sin almacenamiento */ }

  /* ---------------- TEMA ---------------- */
  var THEME_KEY = "pivi_theme";
  function preferred() {
    var saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  var THEME_BAR = { light: "#fbf4ef", dark: "#1f1820" }; // = --bg de theme.css
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    // barra de estado del móvil / ventana de la app, del mismo color que el fondo
    var meta = document.querySelector('meta[name="theme-color"]');
    // (mientras se ve la pantalla de carga, la barra va del azul de la ruleta)
    var splash = document.documentElement.classList.contains("splash-on");
    if (meta) meta.setAttribute("content", splash ? "#1f2544" : (THEME_BAR[t] || THEME_BAR.light));
    var btns = document.querySelectorAll("[data-theme-toggle]");
    btns.forEach(function (b) {
      b.textContent = t === "dark" ? "☀️" : "🌙";
      b.setAttribute("aria-label", t === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
      b.title = b.getAttribute("aria-label");
    });
  }
  function toggleTheme() {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  }
  // Aplica cuanto antes para evitar parpadeo
  applyTheme(preferred());
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest("[data-theme-toggle]");
    if (t) toggleTheme();
  });

  /* ---------------- FORMATO / PUNTOS UI ---------------- */
  function setPointsUI(value, opts) {
    var v = Number(value) || 0;
    document.querySelectorAll("[data-points], #points").forEach(function (el) {
      var prev = Number(el.textContent.replace(/[^\d-]/g, "")) || 0;
      el.textContent = String(v);
      if (opts && opts.bump && v !== prev) {
        var chip = el.closest(".points-chip") || el;
        chip.classList.remove("bump");
        void chip.offsetWidth; // reflow
        chip.classList.add("bump");
      }
    });
  }

  /* ---------------- TOAST ---------------- */
  var toastTimer = null;
  function toast(msg, ms) {
    var el = document.getElementById("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      el.className = "toast hidden";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = "toast";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add("hidden"); }, ms || 1400);
  }

  /* ================================================================
     EFECTOS DE CELEBRACIÓN
     ------------------------------------------------------------
     Un único canvas a pantalla completa (encima de las ventanas) con:
       · confeti de papel que se voltea y cae flotando (rectángulos,
         círculos, corazones, estrellas, tiras) y serpentinas rizadas,
         lanzado por dos «cañones» desde las esquinas de abajo
       · fuegos artificiales (corazones, palmeras, anillos) con destello
       · destellos de purpurina y lluvia de emojis
     Y sonidos sintetizados al momento con Web Audio (sin archivos):
     cañonazos, campanitas, fanfarria de metales, explosiones…
       celebrate({ points })   → ganar puntos (≥ 7 = celebración gorda)
       celebrateReward(emoji)  → canjear un premio (la más grande)
       sfx(nombre)             → "tick", "count", "go", "aww", "win"…
       note(frecuencia, seg)   → nota de vibráfono (Simón)
     Con «reducir movimiento» del sistema: solo destellos suaves.
     ================================================================ */

  /* ---------------- AUDIO ---------------- */
  var AC = null; // contexto de audio (se crea al primer toque)
  var A = null;  // { c: contexto, bus, rev, noise, offline }
  function ctx() {
    if (!AC) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      try { AC = new Ctx(); } catch (e) { return null; }
    }
    if (AC.state !== "running" && AC.resume) {
      try { var pr = AC.resume(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {}
    }
    return AC;
  }
  function graph(c, offline) {
    var g = { c: c, offline: !!offline };
    var comp = c.createDynamicsCompressor(); // que no sature al juntarse varios sonidos
    comp.threshold.value = -12; comp.knee.value = 10; comp.ratio.value = 4;
    comp.attack.value = 0.003; comp.release.value = 0.25;
    var master = c.createGain(); master.gain.value = 0.9;
    comp.connect(master); master.connect(c.destination);
    g.bus = c.createGain(); g.bus.gain.value = 0.8; g.bus.connect(comp);
    // reverberación de sala pequeña, generada al vuelo
    var rate = c.sampleRate, len = Math.floor(rate * 2.2), ir = c.createBuffer(2, len, rate);
    for (var ch = 0; ch < 2; ch++) {
      var d = ir.getChannelData(ch);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    var conv = c.createConvolver(); conv.buffer = ir;
    var wet = c.createGain(); wet.gain.value = 0.35;
    g.rev = c.createGain(); g.rev.connect(conv); conv.connect(wet); wet.connect(comp);
    g.noise = c.createBuffer(1, rate, rate);
    var nd = g.noise.getChannelData(0);
    for (var j = 0; j < nd.length; j++) nd[j] = Math.random() * 2 - 1;
    return g;
  }
  function audio() {
    var c = ctx();
    if (!c) return null;
    if (!A) { try { A = graph(c); } catch (e) { return null; } }
    return A;
  }
  // iPhone y Chrome solo dejan sonar tras un toque: se "desbloquea" el audio
  // en el primer toque, así también suena lo que llega después (la ruleta).
  var UNLOCK = ["pointerdown", "pointerup", "touchend", "keydown", "click"];
  function unlockAudio() {
    var c = ctx();
    if (!c) return;
    try { var b = c.createBufferSource(); b.buffer = c.createBuffer(1, 1, 22050); b.connect(c.destination); b.start(0); } catch (e) {}
    if (c.state === "running") UNLOCK.forEach(function (ev) { document.removeEventListener(ev, unlockAudio, true); });
  }
  UNLOCK.forEach(function (ev) { document.addEventListener(ev, unlockAudio, true); });

  // salida de una "voz": panorama + envío a la reverberación; se desconecta al acabar
  function out(t, life, pan, rev) {
    var c = A.c, g = c.createGain(), last = g, send = null;
    if (pan && c.createStereoPanner) {
      var p = c.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p); last = p;
    }
    last.connect(A.bus);
    if (rev) { send = c.createGain(); send.gain.value = rev; last.connect(send); send.connect(A.rev); }
    if (!A.offline) setTimeout(function () {
      try { g.disconnect(); if (last !== g) last.disconnect(); if (send) send.disconnect(); } catch (e) {}
    }, Math.max(0, (t - c.currentTime + life + 0.5) * 1000));
    return g;
  }
  function env(param, t, peak, a, d) { // ataque rápido y caída exponencial
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    param.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  function amp(dst, t, peak, a, d) { var g = A.c.createGain(); g.connect(dst); env(g.gain, t, peak, a, d); return g; }
  function osc(type, f, t, dur, dst) {
    var o = A.c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.connect(dst); o.start(t); o.stop(t + dur + 0.05);
    return o;
  }
  function st(semi) { return 523.25 * Math.pow(2, semi / 12); } // semitonos desde Do5

  // Campanita (celesta): parciales casi armónicos; los agudos se apagan antes
  var BELL = [[1, 1, 1], [2, 0.38, 0.55], [3, 0.16, 0.35], [5.4, 0.07, 0.2]];
  function bell(f, t, o) {
    o = o || {};
    var dur = o.dur || 1.3, vol = o.vol || 0.18;
    var dst = out(t, dur, o.pan, o.rev == null ? 0.45 : o.rev);
    BELL.forEach(function (p) {
      if (f * p[0] > 15000) return;
      osc("sine", f * p[0], t, dur * p[2], amp(dst, t, vol * p[1], 0.003, dur * p[2]));
    });
  }
  // Marimba: cuerpo redondo + un «toc» agudo muy corto
  function mallet(f, t, o) {
    o = o || {};
    var dur = o.dur || 0.55, vol = o.vol || 0.26;
    var dst = out(t, dur, o.pan, o.rev == null ? 0.25 : o.rev);
    osc("sine", f, t, dur, amp(dst, t, vol, 0.004, dur));
    if (f * 4 < 15000) osc("sine", f * 4, t, dur * 0.2, amp(dst, t, vol * 0.3, 0.002, dur * 0.18));
  }
  // Metales (fanfarria): tres dientes de sierra desafinados por un filtro que «se abre»
  function brass(f, t, dur, o) {
    o = o || {};
    var c = A.c, vol = o.vol || 0.08;
    var dst = out(t, dur + 0.6, o.pan, o.rev == null ? 0.35 : o.rev);
    var lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 1.1;
    lp.frequency.setValueAtTime(f * 1.2, t);
    lp.frequency.exponentialRampToValueAtTime(Math.min(9000, f * 7), t + 0.05);
    lp.frequency.exponentialRampToValueAtTime(Math.min(6000, f * 3.5), t + 0.3);
    var g = c.createGain(); lp.connect(g); g.connect(dst);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.03);
    g.gain.setTargetAtTime(vol * 0.72, t + 0.04, 0.1);
    g.gain.setTargetAtTime(0.0001, t + dur, 0.08);
    var vib = null;
    if (dur > 0.5) { // vibrato suave en las notas largas
      var lfo = c.createOscillator(); vib = c.createGain();
      lfo.frequency.value = 5.2;
      vib.gain.setValueAtTime(0, t); vib.gain.linearRampToValueAtTime(f * 0.007, t + 0.45);
      lfo.connect(vib); lfo.start(t); lfo.stop(t + dur + 0.5);
    }
    [-8, 0, 8].forEach(function (cents) {
      var s = osc("sawtooth", f, t, dur + 0.45, lp);
      s.detune.setValueAtTime(cents, t);
      if (vib) vib.connect(s.frequency);
    });
  }
  // Ruido filtrado: chasquidos, silbidos, explosiones
  function noise(t, dur, type, f0, f1, vol, o) {
    o = o || {};
    var c = A.c, src = c.createBufferSource();
    src.buffer = A.noise; src.loop = true;
    var bf = c.createBiquadFilter(); bf.type = type; bf.Q.value = o.q || 0.8;
    bf.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) bf.frequency.exponentialRampToValueAtTime(f1, t + dur);
    var g = c.createGain();
    if (o.swell) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.75);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    } else env(g.gain, t, vol, o.a || 0.002, dur);
    src.connect(bf); bf.connect(g); g.connect(out(t, dur, o.pan, o.rev || 0));
    src.start(t, Math.random() * 0.8); src.stop(t + dur + 0.05);
  }
  // ¡Pum! de cañón de confeti (y el papel que sale silbando)
  function popper(t, pan) {
    noise(t, 0.1, "bandpass", 2400, 700, 0.7, { pan: pan, q: 0.7, rev: 0.15 });
    noise(t, 0.025, "highpass", 5000, 0, 0.3, { pan: pan });
    var o = osc("sine", 200, t, 0.16, amp(out(t, 0.2, pan, 0), t, 0.45, 0.002, 0.13));
    o.frequency.exponentialRampToValueAtTime(50, t + 0.12);
    noise(t + 0.03, 0.5, "bandpass", 6000, 2500, 0.05, { pan: pan, q: 1.6, rev: 0.4 });
  }
  // Cohete que sube silbando
  function whoosh(t, pan, dur) {
    noise(t, dur, "bandpass", 500, 2600, 0.07, { pan: pan, q: 1.4, swell: true, rev: 0.25 });
    var o = osc("sine", 900, t, dur, amp(out(t, dur, pan, 0.3), t, 0.018, dur * 0.6, dur * 0.4));
    o.frequency.exponentialRampToValueAtTime(2200, t + dur);
  }
  // Explosión: golpe grave + estallido + chisporroteo
  function boom(t, pan, big) {
    noise(t, big ? 1.3 : 0.9, "lowpass", 1600, 140, big ? 0.6 : 0.45, { pan: pan, q: 0.4, rev: 0.5, a: 0.004 });
    var o = osc("sine", 95, t, 0.6, amp(out(t, 0.6, pan, 0.3), t, 0.45, 0.004, 0.5));
    o.frequency.exponentialRampToValueAtTime(36, t + 0.5);
    for (var i = 0; i < 9; i++) {
      noise(t + 0.22 + Math.random() * 0.9, 0.01 + Math.random() * 0.02, "highpass", 2500 + Math.random() * 5000, 0,
        0.06 + Math.random() * 0.12, { pan: pan + (Math.random() - 0.5) * 0.8, rev: 0.3 });
    }
  }
  // Timbal (golpe de la fanfarria)
  function timpani(f, t, vol) {
    var dst = out(t, 1.2, 0, 0.35);
    var o = osc("sine", f * 1.06, t, 1.1, amp(dst, t, vol, 0.005, 1.0));
    o.frequency.exponentialRampToValueAtTime(f, t + 0.08);
    osc("sine", f * 1.5, t, 0.6, amp(dst, t, vol * 0.35, 0.005, 0.5));
    noise(t, 0.12, "lowpass", 800, 200, vol * 0.5, {});
  }
  // Purpurina: notitas agudas al azar (escala pentatónica, siempre suena bonita)
  var PENTA = [0, 2, 4, 7, 9];
  function glitter(t, n, spread, base) {
    for (var i = 0; i < n; i++) {
      var s = PENTA[(Math.random() * 5) | 0] + 12 * ((Math.random() * 2) | 0);
      bell(base * Math.pow(2, s / 12), t + Math.random() * spread,
        { vol: 0.03 + Math.random() * 0.04, dur: 0.7, pan: Math.random() * 1.6 - 0.8, rev: 0.8 });
    }
  }

  var SFX = {
    // ganar puntos: dos cañonazos, arpegio de campanitas y purpurina
    win: function (t) {
      popper(t, -0.65); popper(t + 0.08, 0.65);
      mallet(st(-12), t + 0.1, { vol: 0.22 });
      [0, 4, 7, 12, 16].forEach(function (s, i) { bell(st(s), t + 0.1 + i * 0.07, { pan: -0.5 + i * 0.25, dur: 1.1 }); });
      [7, 12, 16].forEach(function (s) { bell(st(s), t + 0.48, { vol: 0.11, dur: 2 }); });
      mallet(st(-5), t + 0.48, { vol: 0.2, dur: 0.9 });
      glitter(t + 0.6, 7, 1, st(24));
    },
    // muchos puntos: arpegio más largo y brillante (los fuegos suenan aparte)
    big: function (t) {
      popper(t, -0.65); popper(t + 0.08, 0.65);
      mallet(st(-12), t + 0.1, { vol: 0.24 });
      [0, 4, 7, 11, 12, 16, 19].forEach(function (s, i) { bell(st(s), t + 0.1 + i * 0.06, { pan: -0.6 + i * 0.2, dur: 1.2 }); });
      [12, 16, 19, 24].forEach(function (s) { bell(st(s), t + 0.55, { vol: 0.1, dur: 2.2 }); });
      mallet(st(-5), t + 0.55, { vol: 0.2, dur: 1 });
      brass(st(-5), t + 0.55, 0.8, { vol: 0.035 }); brass(st(-8), t + 0.55, 0.8, { vol: 0.03 });
      glitter(t + 0.7, 12, 1.4, st(24));
    },
    // canje de premio: fanfarria de metales, timbal, campanas y purpurina
    reward: function (t) {
      popper(t, -0.65); popper(t + 0.08, 0.65);
      brass(st(-5), t + 0.12, 0.12); brass(st(0), t + 0.26, 0.12); brass(st(4), t + 0.4, 0.12);
      var T = t + 0.56;
      timpani(st(-36), T, 0.5);
      brass(st(7), T, 1.3, { vol: 0.09 });
      [-12, -8, -5].forEach(function (s) { brass(st(s), T, 1.3, { vol: 0.045 }); });
      [12, 16, 19, 24].forEach(function (s, i) { bell(st(s), T + 0.12 + i * 0.08, { dur: 1.6, pan: -0.45 + i * 0.3 }); });
      glitter(T + 0.5, 16, 1.8, st(24));
    },
    // 0 puntos: «oooh…» cariñoso, nada estridente
    aww: function (t) {
      mallet(st(7), t, { vol: 0.2, dur: 0.35 });
      mallet(st(4), t + 0.17, { vol: 0.2, dur: 0.4 });
      var c = A.c, o = osc("triangle", st(0), t + 0.36, 0.95, amp(out(t + 0.36, 1, 0, 0.35), t + 0.36, 0.11, 0.05, 0.85));
      o.frequency.setValueAtTime(st(0), t + 0.5);
      o.frequency.exponentialRampToValueAtTime(st(-5), t + 1.15);
      var lfo = c.createOscillator(), lg = c.createGain();
      lfo.frequency.value = 6; lg.gain.value = 6;
      lfo.connect(lg); lg.connect(o.frequency); lfo.start(t + 0.36); lfo.stop(t + 1.35);
    },
    // récord batido: tres campanitas que suben y un poco de purpurina
    record: function (t) {
      [7, 12, 16, 19].forEach(function (s, i) { bell(st(s), t + i * 0.07, { vol: 0.17, dur: 1, pan: -0.3 + i * 0.2 }); });
      mallet(st(-5), t, { vol: 0.18, dur: 0.6 });
      glitter(t + 0.3, 5, 0.6, st(24));
    },
    // clic de la ruleta al pasar cada casilla
    tick: function (t) {
      noise(t, 0.016, "bandpass", 3000 + Math.random() * 600, 0, 0.45, { q: 1.4 });
      osc("triangle", 1700 + Math.random() * 200, t, 0.03, amp(out(t, 0.05, 0, 0.05), t, 0.18, 0.001, 0.028));
    },
    // cuenta atrás 3·2·1 y ¡Ya!
    count: function (t) { mallet(st(9), t, { vol: 0.38, dur: 0.3, rev: 0.15 }); },
    go: function (t) {
      mallet(st(21), t, { vol: 0.22, dur: 0.5 });
      bell(st(21), t, { vol: 0.12, dur: 0.8 }); bell(st(28), t + 0.03, { vol: 0.07, dur: 0.7 });
    }
  };
  function sfx(name) {
    if (!SFX[name] || !audio()) return;
    try { SFX[name](A.c.currentTime + 0.02); } catch (e) { /* sin sonido */ }
  }
  function playAt(fn) {
    if (!audio()) return;
    try { fn(A.c.currentTime + 0.01); } catch (e) { /* sin sonido */ }
  }
  // Nota de vibráfono (Simón): dura lo que se le pida, con trémolo suave
  function note(f, dur, o) {
    if (!audio()) return;
    o = o || {};
    try {
      var c = A.c, t = c.currentTime + 0.005, d = Math.max(0.12, dur || 0.3), v = o.vol || 0.22;
      var g = c.createGain(); g.connect(out(t, d + 0.6, o.pan, 0.3));
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(v, t + 0.008);
      g.gain.exponentialRampToValueAtTime(v * 0.55, t + Math.min(0.25, d));
      g.gain.setTargetAtTime(0.0001, t + d, 0.09);
      var trem = c.createGain(); trem.gain.value = 1; trem.connect(g);
      var lfo = c.createOscillator(), lg = c.createGain();
      lfo.frequency.value = 5.5; lg.gain.value = 0.18;
      lfo.connect(lg); lg.connect(trem.gain); lfo.start(t); lfo.stop(t + d + 0.6);
      osc("sine", f, t, d + 0.55, trem);
      osc("sine", f * 2, t, d + 0.55, amp(trem, t, 0.25, 0.005, d * 0.6 + 0.1));
      osc("sine", f * 4, t, 0.1, amp(trem, t, 0.12, 0.002, 0.08)); // golpe del mazo
    } catch (e) { /* sin sonido */ }
  }
  // Solo para pruebas: renderiza un sonido sin reproducirlo → Promise<AudioBuffer>
  function renderSfx(name, sec) {
    var Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Off || !SFX[name]) return Promise.reject(new Error("sin audio"));
    var off = new Off(2, Math.floor(44100 * (sec || 4)), 44100), keep = A;
    A = graph(off, true);
    try { SFX[name](0.02); } finally { A = keep; }
    return off.startRendering();
  }

  /* ---------------- CANVAS DE EFECTOS ---------------- */
  function ensureCanvas() {
    var c = document.getElementById("fxCanvas");
    if (!c) {
      c = document.createElement("canvas");
      c.id = "fxCanvas";
      c.className = "fx-canvas";
      c.setAttribute("aria-hidden", "true");
      document.body.appendChild(c);
    }
    return c;
  }
  var FX = { c: null, x: null, W: 0, H: 0, dpr: 1, P: [], Q: [], time: 0, last: 0, raf: 0 };
  // papel: [cara, revés] (el revés más oscuro da sensación de volteo)
  var PAPER = [["#ff4d7d", "#c81d4e"], ["#ff8fab", "#d9607f"], ["#ffbe0b", "#cf8f00"], ["#ffd166", "#dba63a"],
    ["#2ec4b6", "#1a8f84"], ["#4cc9f0", "#2a93b8"], ["#7b8cff", "#4f5fd1"], ["#c77dff", "#9649d1"], ["#ff7b54", "#d1502b"]];
  var FIRE = ["#ff4d7d", "#ffd166", "#c77dff", "#4cc9f0", "#ffbe0b", "#7bf1a8", "#ff8fab"];
  var HEARTS = ["#ff4d7d", "#ff6fa5", "#ff8fab", "#ff3d6e"];
  var GLINT = ["#ffd166", "#ffbe0b", "#ff8fab", "#ffe08a", "#ff6fa5"];
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function pick(a) { return a[(Math.random() * a.length) | 0]; }
  // ¿fondo oscuro? (tema oscuro o una ventana abierta con su velo) → los fuegos brillan sumando luz
  function onDark() {
    return document.documentElement.getAttribute("data-theme") === "dark" || !!document.querySelector(".overlay:not(.hidden)");
  }
  function calm() { return !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches); }

  // formas de tamaño 1 (se escalan al dibujar)
  var SHAPE = null;
  function shapes() {
    if (SHAPE || !window.Path2D) return SHAPE;
    var h = new Path2D();
    h.moveTo(0, 0.9);
    h.bezierCurveTo(-0.9, 0.3, -1.1, -0.5, -0.55, -0.85);
    h.bezierCurveTo(-0.25, -1.05, 0, -0.8, 0, -0.5);
    h.bezierCurveTo(0, -0.8, 0.25, -1.05, 0.55, -0.85);
    h.bezierCurveTo(1.1, -0.5, 0.9, 0.3, 0, 0.9);
    h.closePath();
    var s = new Path2D();
    for (var i = 0; i < 10; i++) {
      var r = i % 2 ? 0.45 : 1.05, a = -Math.PI / 2 + i * Math.PI / 5;
      if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r); else s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    s.closePath();
    var tw = new Path2D(); // destello de 4 puntas
    tw.moveTo(0, -1); tw.quadraticCurveTo(0, 0, 1, 0); tw.quadraticCurveTo(0, 0, 0, 1);
    tw.quadraticCurveTo(0, 0, -1, 0); tw.quadraticCurveTo(0, 0, 0, -1); tw.closePath();
    var c = new Path2D(); c.arc(0, 0, 0.85, 0, Math.PI * 2);
    SHAPE = { heart: h, star: s, twinkle: tw, circle: c };
    return SHAPE;
  }
  // emojis pintados una vez en un canvas pequeño (mucho más rápido que fillText)
  var EMO = {};
  function emojiImg(e) {
    if (EMO[e]) return EMO[e];
    var c = document.createElement("canvas"); c.width = c.height = 64;
    var x = c.getContext("2d");
    x.font = "50px 'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";
    x.textAlign = "center"; x.textBaseline = "middle";
    x.fillText(e, 32, 35);
    return (EMO[e] = c);
  }

  function fx() {
    if (!document.body) return false;
    if (!FX.c || !FX.c.isConnected) { FX.c = ensureCanvas(); FX.x = FX.c.getContext("2d"); FX.W = 0; }
    if (!FX.x) return false;
    shapes(); fit();
    FX.c.style.display = "block";
    if (!FX.raf) { FX.last = performance.now(); FX.raf = requestAnimationFrame(loop); }
    return true;
  }
  function fit() {
    var dpr = Math.min(2, window.devicePixelRatio || 1), W = window.innerWidth, H = window.innerHeight;
    if (W === FX.W && H === FX.H && dpr === FX.dpr) return;
    FX.W = W; FX.H = H; FX.dpr = dpr;
    FX.c.width = Math.round(W * dpr); FX.c.height = Math.round(H * dpr);
  }
  function later(sec, fn) { FX.Q.push({ at: FX.time + sec, fn: fn }); }
  function density() { return Math.max(0.85, Math.min(1.6, Math.sqrt(FX.W * FX.H / 330000))); }

  /* --- partículas --- */
  function paper(x, y, vx, vy, o) {
    o = o || {};
    var col = pick(PAPER), em = o.emoji || null;
    FX.P.push({
      k: em ? "emoji" : "paper", x: x, y: y, vx: vx, vy: vy, em: em,
      sh: o.shape || pick(["rect", "rect", "rect", "circle", "heart", "star", "strip"]),
      c1: col[0], c2: col[1],
      s: em ? rnd(11, 17) : rnd(4, 6.5),
      rot: rnd(0, 6.3), vr: em ? rnd(-1.5, 1.5) : rnd(-5, 5),
      flip: rnd(0, 6.3), vf: em ? rnd(1.5, 4) : rnd(4, 11),
      wob: rnd(0, 6.3), vw: rnd(1.5, 4), sway: rnd(15, 55),
      drag: o.drag || rnd(2.4, 3.6), g: em ? rnd(600, 800) : rnd(560, 760),
      t: 0, max: o.max || rnd(5.5, 7.5), delay: o.delay || 0
    });
  }
  function ribbon(x, y, vx, vy, drag) {
    FX.P.push({
      k: "ribbon", x: x, y: y, vx: vx, vy: vy, c1: pick(PAPER)[0], pts: [],
      ph: rnd(0, 6.3), vph: rnd(5, 9), amp: rnd(3, 6), w: rnd(2.5, 3.8),
      wob: rnd(0, 6.3), vw: rnd(1, 2.5), sway: rnd(20, 40),
      drag: drag, g: rnd(420, 560), t: 0, max: rnd(5, 6.5), delay: 0, len: rnd(60, 110)
    });
  }
  function spark(x, y, vx, vy, col, o) {
    o = o || {};
    FX.P.push({
      k: "spark", x: x, y: y, vx: vx, vy: vy, c1: col, t: 0, max: o.max || rnd(1, 1.5),
      drag: o.drag || 1.7, g: o.g == null ? 110 : o.g, s: o.s || rnd(1.4, 2.4),
      tw: Math.random() < (o.tw == null ? 0.3 : o.tw), delay: 0
    });
  }
  function twinkle(x, y, o) {
    o = o || {};
    FX.P.push({ k: "twinkle", x: x, y: y, vx: 0, vy: o.vy || rnd(-18, -4), c1: o.color || pick(GLINT),
      s: o.s || rnd(6, 13), rot: rnd(0, 0.8), t: 0, max: o.max || rnd(0.5, 0.9), delay: o.delay || 0 });
  }
  function flash(x, y, r, col) { FX.P.push({ k: "flash", x: x, y: y, s: r, c1: col, t: 0, max: 0.45, delay: 0 }); }
  function wave(x, y, r, col, delay) { FX.P.push({ k: "wave", x: x, y: y, s: r, c1: col, t: 0, max: 0.7, delay: delay || 0 }); }
  function rocket(x, ty, col, pat, snd) {
    var y0 = FX.H + 10, T = rnd(0.75, 0.95), h = Math.max(80, y0 - ty);
    FX.P.push({ k: "rocket", x: x, y: y0, vx: rnd(-25, 25), vy: -2 * h / T, g: 2 * h / (T * T),
      c1: col, pat: pat, snd: snd, t: 0, max: T, delay: 0, acc: 0 });
    if (snd) playAt(function (t) { whoosh(t, (x / FX.W * 2 - 1) * 0.7, T); });
  }
  function explode(p) {
    var x = p.x, y = p.y, col = p.c1, i, n, a, sp, u;
    var R = Math.min(FX.W, FX.H) * rnd(0.16, 0.22) * (p.pat === "heart" ? 1.15 : 1);
    flash(x, y, R * 1.4, col);
    if (p.snd) playAt(function (t) { boom(t, (x / FX.W * 2 - 1) * 0.7, p.pat === "heart"); });
    if (p.pat === "heart") {
      n = 64; sp = R * 1.7 / 16; // con freno 1.7 cada chispa recorre ≈ velocidad / 1.7
      for (i = 0; i < n; i++) {
        a = i / n * Math.PI * 2;
        var hx = 16 * Math.pow(Math.sin(a), 3);
        var hy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a));
        spark(x, y, hx * sp, hy * sp, i % 3 ? col : (FX.dark ? "#ffd1dc" : "#e0245e"), { g: 28, max: rnd(1.25, 1.55), tw: 0.15 });
      }
      for (i = 0; i < 16; i++) { // purpurina dentro del corazón
        a = rnd(0, 6.3); u = rnd(0, R * 0.9);
        spark(x, y, Math.cos(a) * u, Math.sin(a) * u, FX.dark ? "#ffe08a" : "#ffb703", { g: 50, max: rnd(0.6, 1.1), s: 1.2, tw: 0.9 });
      }
    } else if (p.pat === "willow") { // palmera dorada que cae como lluvia brillante
      n = 60;
      for (i = 0; i < n; i++) {
        a = rnd(0, 6.3); u = rnd(-1, 1); sp = R * 1.5 * Math.sqrt(1 - u * u);
        spark(x, y, Math.cos(a) * sp, Math.sin(a) * sp, i % 2 ? "#ffd166" : "#ffbe0b", { g: 170, drag: 1.5, max: rnd(1.6, 2.2), s: 1.5, tw: 0.7 });
      }
    } else if (p.pat === "ring") { // anillo + núcleo de otro color
      var col2 = pick(FIRE);
      n = 48;
      for (i = 0; i < n; i++) { a = i / n * Math.PI * 2; sp = R * 1.7 * rnd(0.97, 1.03); spark(x, y, Math.cos(a) * sp, Math.sin(a) * sp, col, { g: 60, max: rnd(1.1, 1.4), tw: 0.2 }); }
      for (i = 0; i < 26; i++) { a = rnd(0, 6.3); sp = R * 0.7 * rnd(0.3, 1); spark(x, y, Math.cos(a) * sp, Math.sin(a) * sp, col2, { g: 80, max: rnd(0.8, 1.2), tw: 0.5 }); }
    } else { // peonía: esfera de chispas a dos colores
      var c2 = pick(FIRE);
      n = 72;
      for (i = 0; i < n; i++) {
        a = rnd(0, 6.3); u = rnd(-1, 1); sp = R * 1.7 * Math.sqrt(1 - u * u);
        spark(x, y, Math.cos(a) * sp, Math.sin(a) * sp, i % 2 ? col : c2, { g: 100, max: rnd(1.1, 1.5) });
      }
    }
  }

  /* --- lanzamientos --- */
  // dos cañones desde las esquinas de abajo, cruzando la pantalla
  function cannons(n, o) {
    o = o || {};
    var W = FX.W, H = FX.H;
    n = Math.round(n * density());
    [-1, 1].forEach(function (side) {
      var x0 = side < 0 ? -8 : W + 8, y0 = H + 8, i;
      for (i = 0; i < n; i++) {
        var drag = rnd(2.4, 3.6);
        var em = o.emojis && Math.random() < (o.emojiChance || 0) ? pick(o.emojis) : null;
        paper(x0, y0, -side * W * rnd(0.1, 0.72) * drag, -H * rnd(0.3, 1.02) * drag * 1.12, { drag: drag, emoji: em });
      }
      for (i = 0; i < (o.ribbons || 4); i++) {
        ribbon(x0, y0, -side * W * rnd(0.12, 0.5) * 2.5, -H * rnd(0.5, 0.95) * 2.5 * 1.15, 2.5);
      }
    });
  }
  // lluvia desde arriba (papel y/o emojis), entra poco a poco
  function rain(n, o) {
    o = o || {};
    n = Math.round(n * density());
    for (var i = 0; i < n; i++) {
      var em = o.emojis && Math.random() < (o.emojiChance == null ? 1 : o.emojiChance) ? pick(o.emojis) : null;
      paper(rnd(0, FX.W), -rnd(20, FX.H * 0.6), rnd(-40, 40), rnd(0, 120), { emoji: em, max: 10 });
    }
  }
  function sparkles(n, cx, cy, rx, ry, spread) {
    for (var i = 0; i < n; i++) twinkle(cx + rnd(-rx, rx), cy + rnd(-ry, ry), { delay: rnd(0, spread) });
  }
  function fireworks(n, o) {
    o = o || {};
    var pats = o.patterns || ["heart", "peony", "willow", "heart", "ring", "peony"];
    var off = Math.random();
    for (var i = 0; i < n; i++) (function (i) {
      later((o.start || 0) + i * (o.gap || 0.42) + rnd(0, 0.1), function () {
        var pat = pats[i % pats.length];
        var x = FX.W * (0.18 + 0.64 * ((off + i * 0.618) % 1)); // repartidos, sin amontonarse
        rocket(x, FX.H * rnd(0.14, 0.38), pat === "heart" ? pick(HEARTS) : pick(FIRE), pat, o.sound !== false);
      });
    })(i);
  }

  /* --- animación --- */
  function step(p, dt) {
    if (p.delay > 0) { p.delay -= dt; return true; }
    p.t += dt;
    var k = p.k;
    if (k === "rocket") {
      p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      p.acc += dt;
      while (p.acc > 0.014) { p.acc -= 0.014; spark(p.x, p.y, rnd(-30, 30), rnd(30, 110), FX.dark ? "#ffd9a0" : "#ffa94d", { max: rnd(0.25, 0.45), g: 200, drag: 2, s: 1.3, tw: 0 }); }
      if (p.t >= p.max) { explode(p); return false; }
      return true;
    }
    if (p.t >= p.max) return false;
    if (k === "paper" || k === "emoji" || k === "ribbon") {
      var f = Math.exp(-p.drag * dt);
      p.vy += p.g * dt; p.vx *= f; p.vy *= f;
      p.wob += p.vw * dt;
      p.x += (p.vx + Math.sin(p.wob) * p.sway) * dt; p.y += p.vy * dt;
      if (k === "ribbon") {
        p.ph += p.vph * dt;
        var pts = p.pts, L = pts[pts.length - 1];
        if (!L || Math.abs(L.x - p.x) + Math.abs(L.y - p.y) > 3) pts.push({ x: p.x, y: p.y });
        // la cola mide como mucho p.len (aunque suba muy rápido)
        for (var j = pts.length - 1, tot = 0; j > 0; j--) {
          var ex = pts[j].x - pts[j - 1].x, ey = pts[j].y - pts[j - 1].y, sl = Math.sqrt(ex * ex + ey * ey);
          if (tot + sl > p.len) {
            var fr = (p.len - tot) / sl;
            pts[j - 1] = { x: pts[j].x - ex * fr, y: pts[j].y - ey * fr };
            pts.splice(0, j - 1);
            break;
          }
          tot += sl;
        }
      } else { p.rot += p.vr * dt; p.flip += p.vf * dt; }
      return !(p.y > FX.H + 60 && p.vy > 0);
    }
    if (k === "spark") {
      var d = Math.exp(-p.drag * dt);
      p.vy += p.g * dt; p.vx *= d; p.vy *= d;
      p.x += p.vx * dt; p.y += p.vy * dt;
      return p.y < FX.H + 20;
    }
    if (k === "twinkle") p.y += p.vy * dt;
    return true;
  }
  function fade(p) { return Math.max(0, Math.min(1, (p.max - p.t) / 0.7)); }
  function drawGlow(x, p, dpr) {
    var u = p.t / p.max, a;
    if (p.k === "spark") {
      a = u < 0.55 ? 1 : Math.max(0, (1 - u) / 0.45);
      if (p.tw && u > 0.35 && Math.sin(p.t * 42 + p.x) < -0.2) a *= 0.2; // titila
      var tx = p.x - p.vx * 0.045, ty = p.y - p.vy * 0.045;
      x.strokeStyle = u < 0.1 && FX.dark ? "#fff6e0" : p.c1;
      x.beginPath(); x.moveTo(tx, ty); x.lineTo(p.x, p.y);
      x.globalAlpha = a * 0.22; x.lineWidth = p.s * 3.2; x.stroke();
      x.globalAlpha = a; x.lineWidth = p.s; x.stroke();
    } else if (p.k === "rocket") {
      x.fillStyle = p.c1; x.globalAlpha = 0.35;
      x.beginPath(); x.arc(p.x, p.y, 6, 0, 6.29); x.fill();
      x.fillStyle = FX.dark ? "#fff8e8" : p.c1; x.globalAlpha = 1;
      x.beginPath(); x.arc(p.x, p.y, 2.4, 0, 6.29); x.fill();
    } else if (p.k === "flash") {
      var r = p.s * (0.35 + 0.65 * u);
      var gr = x.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      gr.addColorStop(0, FX.dark ? "#fff4dc" : p.c1); gr.addColorStop(0.25, p.c1); gr.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = gr; x.globalAlpha = (FX.dark ? 0.5 : 0.28) * (1 - u) * (1 - u);
      x.beginPath(); x.arc(p.x, p.y, r, 0, 6.29); x.fill();
    } else if (p.k === "wave") {
      var e = 1 - Math.pow(1 - u, 3);
      x.strokeStyle = p.c1; x.globalAlpha = 0.6 * (1 - u); x.lineWidth = 1 + 7 * (1 - u);
      x.beginPath(); x.arc(p.x, p.y, p.s * e, 0, 6.29); x.stroke();
    }
  }
  function drawSolid(x, p, dpr) {
    var a = fade(p), cr, sr, s;
    if (p.k === "paper") {
      var sy = Math.cos(p.flip);
      cr = Math.cos(p.rot); sr = Math.sin(p.rot); s = p.s * dpr;
      x.setTransform(cr * s, sr * s, -sr * sy * s, cr * sy * s, p.x * dpr, p.y * dpr);
      x.globalAlpha = a; x.fillStyle = sy >= 0 ? p.c1 : p.c2;
      if (p.sh === "rect" || !SHAPE) x.fillRect(-1, -0.62, 2, 1.24);
      else if (p.sh === "strip") x.fillRect(-0.3, -1.6, 0.6, 3.2);
      else x.fill(SHAPE[p.sh]);
    } else if (p.k === "emoji") {
      var sx = Math.cos(p.flip); // gira como una moneda
      cr = Math.cos(p.rot); sr = Math.sin(p.rot); s = p.s / 32 * dpr;
      x.setTransform(cr * s * sx, sr * s * sx, -sr * s, cr * s, p.x * dpr, p.y * dpr);
      x.globalAlpha = a; x.drawImage(emojiImg(p.em), -32, -32);
    } else if (p.k === "ribbon") {
      // se recorre la cola cada 4 px y se riza con una onda que avanza
      var pts = p.pts, n = pts.length, dist = 0, first = true;
      if (n < 2) return;
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.beginPath();
      for (var j = n - 1; j > 0; j--) {
        var P0 = pts[j], dx = pts[j - 1].x - P0.x, dy = pts[j - 1].y - P0.y, sl = Math.sqrt(dx * dx + dy * dy) || 0.001;
        var nx = -dy / sl, ny = dx / sl;
        for (var d = 0; d < sl; d += 4) {
          var off = Math.sin(p.ph + (dist + d) * 0.2) * p.amp * Math.min(1, (dist + d) / 18);
          var px = P0.x + dx * d / sl + nx * off, py = P0.y + dy * d / sl + ny * off;
          if (first) { x.moveTo(px, py); first = false; } else x.lineTo(px, py);
        }
        dist += sl;
      }
      x.globalAlpha = a; x.strokeStyle = p.c1; x.lineWidth = p.w; x.stroke();
    } else if (p.k === "twinkle" && SHAPE) {
      var u = p.t / p.max, sc = Math.sin(Math.PI * u) * p.s * dpr;
      cr = Math.cos(p.rot); sr = Math.sin(p.rot);
      x.setTransform(cr * sc, sr * sc, -sr * sc, cr * sc, p.x * dpr, p.y * dpr);
      x.globalAlpha = 1; x.fillStyle = p.c1; x.fill(SHAPE.twinkle);
    }
  }
  function loop(now) {
    var dt = Math.min(0.034, Math.max(0, (now - FX.last) / 1000)), i;
    FX.last = now; FX.time += dt;
    FX.dark = onDark();
    fit();
    var due = FX.Q.filter(function (q) { return q.at <= FX.time; });
    if (due.length) {
      FX.Q = FX.Q.filter(function (q) { return q.at > FX.time; });
      due.forEach(function (q) { try { q.fn(); } catch (e) {} });
    }
    // (las chispas que nacen durante el paso se añaden al final de P y también avanzan)
    var P = FX.P, alive = [];
    for (i = 0; i < P.length; i++) if (step(P[i], dt)) alive.push(P[i]);
    if (alive.length > 2200) alive = alive.slice(alive.length - 2200); // por si se encadenan muchas
    FX.P = alive;

    var x = FX.x, dpr = FX.dpr;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1; x.globalCompositeOperation = "source-over";
    x.clearRect(0, 0, FX.c.width, FX.c.height);
    // 1) luces de los fuegos (se suman entre sí: brillan)
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.globalCompositeOperation = FX.dark ? "lighter" : "source-over";
    x.lineCap = "round"; x.lineJoin = "round";
    for (i = 0; i < alive.length; i++) {
      var p = alive[i];
      if (p.delay > 0) continue;
      if (p.k === "spark" || p.k === "rocket" || p.k === "flash" || p.k === "wave") drawGlow(x, p, dpr);
    }
    // 2) papel, emojis, serpentinas y destellos por encima
    x.globalCompositeOperation = "source-over";
    for (i = 0; i < alive.length; i++) {
      var q = alive[i];
      if (q.delay > 0 || q.y < -40) continue;
      if (q.k === "paper" || q.k === "emoji" || q.k === "ribbon" || q.k === "twinkle") drawSolid(x, q, dpr);
    }
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1;

    if (FX.P.length || FX.Q.length) FX.raf = requestAnimationFrame(loop);
    else { x.clearRect(0, 0, FX.c.width, FX.c.height); FX.c.style.display = "none"; FX.raf = 0; }
  }

  /* ---------------- API ---------------- */
  // Compatibilidad: confeti(ms) o confeti({count, emojis, emojiChance})
  function confetti(opts) {
    if (typeof opts === "number") opts = { duration: opts };
    opts = opts || {};
    if (!fx()) return;
    if (calm()) { sparkles(12, FX.W / 2, FX.H * 0.38, Math.min(FX.W * 0.4, 240), FX.H * 0.14, 0.8); return; }
    cannons(Math.round((opts.count || 180) / 2.4), { emojis: opts.emojis, emojiChance: opts.emojiChance });
  }
  function fireworksFx(n, opts) {
    opts = opts || {};
    if (!fx() || calm()) return;
    fireworks(n || 4, opts);
  }

  /* POP grande de emoji (recompensa) con rayos de sol girando detrás */
  function bigEmojiPop(emoji) {
    if (!document.body) return;
    var reduce = calm();
    var wrap = document.createElement("div");
    wrap.setAttribute("aria-hidden", "true");
    wrap.className = "fx-pop";
    wrap.style.cssText = "position:fixed;left:50%;top:40%;width:0;height:0;z-index:1200;pointer-events:none;";
    var rays = document.createElement("div");
    var R = "clamp(240px,78vw,460px)";
    rays.style.cssText = "position:absolute;left:0;top:0;width:" + R + ";height:" + R + ";border-radius:50%;opacity:0;" +
      "background:radial-gradient(circle,rgba(255,240,190,.95) 0,rgba(255,214,120,.5) 22%,rgba(255,190,120,0) 60%)," +
      "repeating-conic-gradient(from 0deg,rgba(255,206,100,.6) 0deg 8deg,rgba(255,206,100,0) 8deg 22.5deg);" +
      "-webkit-mask-image:radial-gradient(circle,#000 20%,transparent 68%);mask-image:radial-gradient(circle,#000 20%,transparent 68%);" +
      "will-change:transform,opacity;";
    var el = document.createElement("div");
    el.textContent = emoji || "🎁";
    el.style.cssText = "position:absolute;left:0;top:0;font-size:clamp(84px,22vw,190px);line-height:1;" +
      "filter:drop-shadow(0 12px 26px rgba(0,0,0,.35));will-change:transform,opacity;";
    wrap.appendChild(rays); wrap.appendChild(el);
    document.body.appendChild(wrap);
    var C = "translate(-50%,-50%) ";
    var fe = reduce
      ? [{ transform: C + "scale(1)", opacity: 1 }, { transform: C + "scale(1)", opacity: 0 }]
      : [
        { transform: C + "scale(.2) rotate(-20deg)", opacity: 0 },
        { transform: C + "scale(1.18) rotate(8deg)", opacity: 1, offset: .3 },
        { transform: C + "scale(.98) rotate(-3deg)", opacity: 1, offset: .46 },
        { transform: C + "scale(1.04) rotate(0deg)", opacity: 1, offset: .78 },
        { transform: "translate(-50%,-75%) scale(.9) rotate(0deg)", opacity: 0 }
      ];
    var fr = reduce
      ? [{ transform: C + "scale(1)", opacity: 0 }, { transform: C + "scale(1)", opacity: .7, offset: .3 }, { transform: C + "scale(1)", opacity: 0 }]
      : [
        { transform: C + "scale(.3) rotate(0deg)", opacity: 0 },
        { transform: C + "scale(1.05) rotate(40deg)", opacity: 1, offset: .25 },
        { transform: C + "scale(1) rotate(110deg)", opacity: .9, offset: .75 },
        { transform: C + "scale(1.1) rotate(150deg)", opacity: 0 }
      ];
    var a1 = el.animate(fe, { duration: reduce ? 1100 : 2300, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" });
    rays.animate(fr, { duration: reduce ? 1100 : 2600, easing: "ease-out", fill: "forwards" });
    setTimeout(function () { wrap.remove(); }, reduce ? 1200 : 2700);
    return a1;
  }

  /* Celebración al ganar puntos. opts: { points, big, sound } */
  function celebrate(opts) {
    if (typeof opts === "number") opts = { duration: opts };
    opts = opts || {};
    var big = !!opts.big || (Number(opts.points) || 0) >= 7;
    var snd = opts.sound !== false;
    if (snd) sfx(big ? "big" : "win");
    if (!fx()) return;
    var W = FX.W, H = FX.H;
    if (calm()) { sparkles(14, W / 2, H * 0.38, Math.min(W * 0.4, 240), H * 0.14, 0.9); return; }
    cannons(big ? 95 : 70, { ribbons: big ? 6 : 4 });
    sparkles(big ? 18 : 12, W / 2, H * 0.36, Math.min(W * 0.42, 260), H * 0.16, 1.2);
    if (big) {
      fireworks(3, { start: 0.3, gap: 0.5, sound: snd, patterns: ["heart", "peony", "willow"] });
      later(0.5, function () { rain(28, { emojis: ["💖", "💕", "✨"], emojiChance: 0.4 }); });
    }
  }

  /* Celebración de canje de premio: lo más grande */
  function celebrateReward(emoji) {
    emoji = emoji || "🎁";
    sfx("reward");
    bigEmojiPop(emoji);
    if (!fx()) return;
    var W = FX.W, H = FX.H;
    if (calm()) { sparkles(20, W / 2, H * 0.4, Math.min(W * 0.4, 260), H * 0.16, 1.2); return; }
    cannons(110, { ribbons: 7, emojis: [emoji, "💖"], emojiChance: 0.1 });
    wave(W / 2, H * 0.4, Math.min(W, H) * 0.42, "#ffd166", 0.55);
    wave(W / 2, H * 0.4, Math.min(W, H) * 0.3, "#ff8fab", 0.7);
    sparkles(26, W / 2, H * 0.4, Math.min(W * 0.42, 280), H * 0.2, 1.8);
    later(0.6, function () { rain(46, { emojis: [emoji, "💖", "✨", "💕"], emojiChance: 0.45 }); });
    fireworks(6, { start: 0.55, gap: 0.4 });
  }

  // Compatibilidad con los nombres anteriores
  function jingle() { sfx("win"); }
  function fanfare() { sfx("reward"); }

  /* ---------------- TOQUE INSTANTÁNEO ----------------
     Para juegos de velocidad (reflejos, atrapa, simón): reacciona al
     APOYAR el dedo (pointerdown) y no al levantarlo (click), que en el
     móvil llega tarde o se pierde si el dedo se mueve un poco.
     El teclado (Enter/Espacio sobre un botón) sigue funcionando. */
  function onTap(el, fn) {
    if (!el) return;
    if (!window.PointerEvent) { el.addEventListener("click", fn); return; }
    el.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      fn(e);
    });
    el.addEventListener("click", function (e) {
      if (e.detail === 0) fn(e); // click de teclado o lector de pantalla
    });
  }

  /* ---------------- MÓVIL: TABLERO A LA VISTA ----------------
     Al empezar una partida en el móvil, desplaza la página para que
     se vean a la vez los datos (tiempo, aciertos…) y el tablero. */
  var START_IDS = ["choosePractice", "chooseChallenge", "practiceBtn", "challengeBtn", "startBtn", "restartBtn", "newBtn", "modalAgain"];
  function isPhone() {
    return window.matchMedia && matchMedia("(max-width: 760px)").matches;
  }
  function focusGame() {
    var anchor = document.querySelector(".panel .info");
    if (!anchor || !isPhone()) return;
    // si se abrió un aviso (p. ej. "⛔ No disponible"), no movemos nada
    var open = document.querySelector(".overlay:not(.hidden)");
    if (open) return;
    var top = anchor.getBoundingClientRect().top;
    var headerH = (document.querySelector(".app-header") || { offsetHeight: 64 }).offsetHeight;
    if (top > headerH + 4 && top < headerH + 40) return; // ya está en su sitio
    var calm = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    anchor.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("button");
    if (b && START_IDS.indexOf(b.id) !== -1) setTimeout(focusGame, 80);
  });

  /* ---------------- RETO EN CURSO: no salir sin querer ----------------
     Cada juego registra cómo saber si hay un reto a medias. Mientras lo
     haya, tocar un enlace (⬅️, 🏠, logo, pestañas) pide confirmación y
     el navegador avisa antes de recargar o cerrar la página. */
  var guardFn = null;
  function guardChallenge(isRunning) { guardFn = isRunning; }
  function challengeRunning() { try { return !!(guardFn && guardFn()); } catch (e) { return false; } }
  var LEAVE_MSG = "Tienes un reto a medias: si sales ahora se pierde (0 puntos) y no se puede repetir este finde.\n\n¿Salir igualmente?";
  function confirmLeave(msg) {
    if (!challengeRunning()) return true;
    return window.confirm(msg || LEAVE_MSG);
  }
  var leaveOk = false; // ya confirmó al tocar el enlace: no preguntar dos veces
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href]");
    if (!a || !challengeRunning()) return;
    if (!confirmLeave()) { e.preventDefault(); e.stopImmediatePropagation(); }
    else { leaveOk = true; setTimeout(function () { leaveOk = false; }, 1500); }
  }, true);
  window.addEventListener("beforeunload", function (e) {
    if (challengeRunning() && !leaveOk) { e.preventDefault(); e.returnValue = ""; }
  });

  /* ---------------- VENTANA ABIERTA: página quieta y a la medida ----------------
     Mientras una ventana (ov) está abierta: la página de detrás no se mueve y
     la ventana ocupa justo lo que se ve, también con el teclado abierto (en el
     iPhone el teclado tapa la página sin encogerla: la cabecera se iba por
     arriba y no se podía volver). Devuelve la función que lo deshace. */
  var locks = 0, lockY = 0;
  function reveal(ov) { // el campo donde se escribe, siempre a la vista
    var a = document.activeElement;
    if (!a || !ov.contains(a) || !/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    var sc = a.parentElement;
    while (sc && sc !== ov && !/auto|scroll/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    if (!sc || sc === ov) return;
    var r = a.getBoundingClientRect(), v = sc.getBoundingClientRect(), gap = 14;
    if (r.top < v.top + gap || r.height > v.height - 2 * gap) sc.scrollTop += r.top - v.top - gap;
    else if (r.bottom > v.bottom - gap) sc.scrollTop += r.bottom - v.bottom + gap;
  }
  function lockPage(ov) {
    var de = document.documentElement, b = document.body, vv = window.visualViewport, done = false;
    if (locks++ === 0) {
      lockY = window.scrollY;
      var bar = window.innerWidth - de.clientWidth; // barra de scroll (ordenador): que no dé un salto
      b.style.position = "fixed"; b.style.top = -lockY + "px"; b.style.left = "0"; b.style.right = bar + "px";
      de.style.setProperty("--lock-y", lockY + "px");
      de.classList.add("page-locked");
    }
    function fit() {
      if (!vv || vv.scale > 1.01) return; // zoom hecho a propósito con los dedos: no se toca
      ov.style.bottom = "auto";
      ov.style.top = vv.offsetTop + "px";
      ov.style.height = vv.height + "px";
    }
    function onResize() { fit(); reveal(ov); }
    if (vv) { vv.addEventListener("resize", onResize); vv.addEventListener("scroll", fit); fit(); }
    return function () {
      if (done) return;
      done = true;
      if (vv) { vv.removeEventListener("resize", onResize); vv.removeEventListener("scroll", fit); }
      if (--locks > 0) return;
      b.style.position = b.style.top = b.style.left = b.style.right = "";
      de.classList.remove("page-locked");
      de.style.removeProperty("--lock-y");
      de.style.scrollBehavior = "auto"; // vuelve donde estaba, sin animación
      window.scrollTo(0, lockY);
      de.style.scrollBehavior = "";
    };
  }

  /* ---------------- "▶ EMPEZAR": el juego no arranca solo ----------------
     Al elegir modo, el tablero se queda quieto con un botón grande encima.
     Al tocarlo: opts.onBegin() (p. ej. gastar el reto; si devuelve false
     no se empieza), cuenta atrás 3·2·1 y opts.onStart() arranca el juego.
     Solo hay una puerta a la vez: abrir otra (cambiar de modo) cierra la anterior. */
  var gate = null;
  function cancelGate() { if (gate) { var g = gate; gate = null; g.close(); } }
  function readyGate(container, opts) {
    cancelGate();
    opts = opts || {};
    if (!container) { if (!opts.onBegin || opts.onBegin() !== false) { if (opts.onStart) opts.onStart(); } return null; }

    var el = document.createElement("div");
    el.className = "ready-gate";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn primary ready-btn";
    btn.textContent = "▶ " + (opts.label || "Empezar");
    el.appendChild(btn);
    if (opts.hint) {
      var hint = document.createElement("div");
      hint.className = "ready-hint";
      hint.textContent = opts.hint;
      el.appendChild(hint);
    }
    container.classList.add("ready-host");
    container.appendChild(el);

    var timers = [];
    var g = {
      close: function () {
        timers.forEach(clearTimeout);
        if (el.parentNode) el.parentNode.removeChild(el);
        container.classList.remove("ready-host");
      }
    };
    gate = g;

    // que el toque en la puerta no llegue al tablero (p. ej. el panel de Reflejos)
    el.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
    btn.addEventListener("click", function () {
      if (gate !== g) return;
      if (opts.onBegin && opts.onBegin() === false) { cancelGate(); return; }
      var n = opts.countdown === 0 ? 0 : (opts.countdown || 3);
      var calm = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
      function go() { if (gate !== g) return; gate = null; g.close(); if (opts.onStart) opts.onStart(); }
      if (!n || calm) { go(); return; }
      el.innerHTML = "";
      var count = document.createElement("div");
      count.className = "ready-count";
      el.appendChild(count);
      (function tick(k) {
        if (gate !== g) return;
        count.textContent = k > 0 ? String(k) : "¡Ya!";
        sfx(k > 0 ? "count" : "go");
        count.style.animation = "none"; void count.offsetWidth; count.style.animation = "";
        timers.push(setTimeout(function () { if (k > 0) tick(k - 1); else go(); }, k > 0 ? 520 : 320));
      })(n);
    });
    setTimeout(function () { try { btn.focus({ preventScroll: true }); } catch (e) {} }, 0);
    return g;
  }

  /* ---------------- VENTANA DE INICIO DE LOS JUEGOS: poder salir ----------------
     "¿Cómo quieres jugar?" no obligaba a elegir: ahora tiene ✕ (cerrar y
     ver el juego/reglas), "Volver a Retos", toque fuera y tecla Esc. */
  function enhanceStartModal() {
    var ov = document.querySelector(".start-overlay");
    if (!ov || ov.getAttribute("data-enhanced")) return;
    ov.setAttribute("data-enhanced", "1");
    var modal = ov.querySelector(".start-modal");
    var actions = ov.querySelector(".start-actions");
    function close() { ov.classList.add("hidden"); }
    if (modal) {
      var x = document.createElement("button");
      x.type = "button";
      x.className = "modal-close";
      x.setAttribute("aria-label", "Cerrar");
      x.title = "Cerrar";
      x.textContent = "✕";
      x.addEventListener("click", close);
      modal.insertBefore(x, modal.firstChild);
    }
    if (actions) {
      var back = document.createElement("a");
      back.className = "btn ghost";
      back.href = "retos.html";
      back.textContent = "⬅️ Volver a Retos";
      actions.appendChild(back);
    }
    ov.addEventListener("click", function (e) { if (e.target === ov) close(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !ov.classList.contains("hidden")) close();
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", enhanceStartModal);
  else enhanceStartModal();

  /* ---------------- APP INSTALABLE (service worker) ---------------- */
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () { /* sin modo offline */ });
    });
  }

  /* ---------------- FECHAS (solo pistas de UI) ---------------- */
  var DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  function isoDate(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function isWeekend(d) { var n = (d || new Date()).getDay(); return n === 0 || n === 6; }
  function isWheelDay(d) { var n = (d || new Date()).getDay(); return n === 1 || n === 3; }
  function dayName(d) { return DAYS[(d || new Date()).getDay()]; }

  window.PiviCore = {
    applyTheme: applyTheme, toggleTheme: toggleTheme, preferred: preferred,
    setPointsUI: setPointsUI, toast: toast, onTap: onTap, focusGame: focusGame,
    guardChallenge: guardChallenge, confirmLeave: confirmLeave, challengeRunning: challengeRunning,
    readyGate: readyGate, cancelGate: cancelGate, lockPage: lockPage,
    celebrate: celebrate, celebrateReward: celebrateReward,
    confetti: confetti, fireworks: fireworksFx, jingle: jingle, fanfare: fanfare, bigEmojiPop: bigEmojiPop,
    sfx: sfx, note: note, _renderSfx: renderSfx,
    isoDate: isoDate, isWeekend: isWeekend, isWheelDay: isWheelDay, dayName: dayName, DAYS: DAYS
  };
  window.PiviFX = { celebrate: celebrate, celebrateReward: celebrateReward }; // alias retro-compat
})();
