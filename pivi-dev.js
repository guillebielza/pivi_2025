/* ============================================================
   pivi-dev.js — Modo desarrollador (SOLO para el dueño)
   ------------------------------------------------------------
   - Activación secreta: 5 toques en «Pivi» (cabecera de la portada) + PIN.
   - AISLAMIENTO: mientras Dev está ON, todos los datos del juego
     se guardan en un "sandbox" (prefijo pividev::) y la
     SINCRONIZACIÓN se pausa. Tus puntos/canjeos reales no se tocan.
     Al salir de Dev y recargar, vuelves a tus datos reales.
   - Capacidades: saltar reglas (ruleta/retos), editar puntos y
     candados, forzar recompensas y celebración y viajar en el tiempo.
   - Pivi es de UNA persona: ella juega y lo disfruta; el dueño lo
     controla desde aquí (premios, códigos, ruleta, notas).

   Carga este script DESPUÉS de cloud-config.js y ANTES de
   pivi-ledger.js / cloud-sync.js.
   ============================================================ */
(function () {
  "use strict";

  /* ====== CONFIG: cambia tu PIN aquí ====== */
  var DEV_PIN = "2026";          // <-- tu PIN secreto (cámbialo)
  var TAPS_NEEDED = 5;           // toques en «Pivi» para pedir PIN
  var TAP_WINDOW_MS = 1500;      // ventana de tiempo entre toques

  /* ====== claves ====== */
  var FLAG = "pivi_dev_on";          // local, NO se sincroniza
  var DATE_KEY = "pivi_dev_date";    // fecha simulada (ISO) o vacío
  var BYPASS_KEY = "pivi_dev_bypass";// "1" = saltar reglas
  var FORCE_KEY = "pivi_dev_force";  // "1" = todas las recompensas disponibles
  var SBX = "pividev::";             // prefijo del sandbox

  var SNAP_KEY = "pivi_dev_realsnap"; // copia de tus datos REALES al entrar (se restaura al salir)

  function isGameKey(k) {
    if (!k || k.indexOf(SBX) === 0) return false;
    var exact = ["points", "redeemedRewards", "revokedRewards", "usedCodes", "activityLog", "pivi_streak",
                 "pivi_pending_ev", "pivi_feed_seen", "pivi_fixes", "pivi_updated_at", "pivi_canjes", "pivi_meses",
                 "pivi_records"];
    if (exact.indexOf(k) !== -1) return true;
    var pref = ["wheel_spin_", "weekend_played_", "weekend_rewarded_", "quiz_daily_", "wordle_daily_", "wordle_"];
    for (var i = 0; i < pref.length; i++) if (k.indexOf(pref[i]) === 0) return true;
    return false;
  }

  /* ---------- accesos NATIVOS al almacenamiento ----------
     OJO: hay que parchear Storage.prototype, NO localStorage.setItem.
     Safari (iPhone) y Firefox no dejan cambiar el método en el propio
     localStorage: guardan la función como un dato y siguen escribiendo
     en las claves REALES. Por eso el sandbox no aislaba en el iPhone
     (el 17-nov-2026 un canje de prueba llegó a los datos reales). */
  var SP = Storage.prototype;
  var N = { get: SP.getItem, set: SP.setItem, rem: SP.removeItem, clear: SP.clear };
  function _get(k) { return N.get.call(localStorage, k); }
  function _set(k, v) { return N.set.call(localStorage, k, v); }
  function _rem(k) { return N.rem.call(localStorage, k); }
  function realKeys() {
    var out = [];
    for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (isGameKey(k)) out.push(k); }
    return out;
  }

  var DEV = false;
  try { DEV = _get(FLAG) === "1"; } catch (e) {}
  var SANDBOX_FAILED = false;

  /* ---------- reloj (viaje en el tiempo) ---------- */
  window.PiviClock = {
    now: function () {
      if (window.PIVI_DEV) {
        var f = _get(DATE_KEY);
        if (f) { var d = new Date(f); if (!isNaN(d.getTime())) return d; }
      }
      return new Date();
    }
  };

  if (DEV) {
    /* 1) SANDBOX: redirige las claves del juego a pividev:: (solo en localStorage) */
    var mapKey = function (store, k) { return (store === window.localStorage && isGameKey(k)) ? SBX + k : k; };
    var ok = false;
    try {
      SP.getItem = function (k) { return N.get.call(this, mapKey(this, k)); };
      SP.setItem = function (k, v) { return N.set.call(this, mapKey(this, k), v); };
      SP.removeItem = function (k) { return N.rem.call(this, mapKey(this, k)); };
      SP.clear = function () { // en Dev, "borrar todo" solo borra el sandbox
        if (this !== window.localStorage) return N.clear.call(this);
        var ks = [];
        for (var i = 0; i < this.length; i++) { var k = this.key(i); if (k && k.indexOf(SBX) === 0) ks.push(k); }
        ks.forEach(function (k) { _rem(k); });
      };

    /* 2) COMPROBACIÓN: ¿de verdad va al sandbox? Si no, NO hay modo Dev
          (más vale quedarse sin pruebas que tocar los datos reales). */
      var PK = "weekend_played___sandbox_probe";
      localStorage.setItem(PK, "1");
      ok = _get(SBX + PK) === "1" && _get(PK) === null && localStorage.getItem(PK) === "1";
      _rem(SBX + PK); _rem(PK);
    } catch (e) { ok = false; }
    if (!ok) {
      try { SP.getItem = N.get; SP.setItem = N.set; SP.removeItem = N.rem; SP.clear = N.clear; } catch (e) {}
      try { _rem(FLAG); } catch (e) {}
      DEV = false;
      SANDBOX_FAILED = true;
    }
  }
  window.PIVI_DEV = DEV;

  if (DEV) {
    /* 3) PAUSAR sincronización (cloud-sync verá que no hay config) */
    window.PIVI_CLOUD = null;

    /* 3) flags de capacidades (vivos, leídos por app.js / points-policy) */
    window.PIVI_DEV_BYPASS = _get(BYPASS_KEY) === "1";
    window.PIVI_DEV_FORCE_AVAILABLE = _get(FORCE_KEY) === "1";

    /* 4) que se NOTE: si te olvidas de salir, lo que juegues aquí no cuenta */
    document.documentElement.classList.add("pivi-dev");
  }

  /* ============================================================
     Activación / desactivación
     ============================================================ */
  function enableDev() {
    try {
      var snap = {};
      realKeys().forEach(function (k) {
        snap[k] = _get(k);
        // siembra el sandbox con una copia de tus datos reales (solo lo que falte)
        if (_get(SBX + k) == null) _set(SBX + k, _get(k));
      });
      // copia de seguridad de lo REAL: al salir se deja exactamente así
      _set(SNAP_KEY, JSON.stringify({ ts: new Date().toISOString(), data: snap }));
    } catch (e) {}
    _set(FLAG, "1");
    location.reload();
  }
  // Al salir: tus datos reales vuelven a como estaban al entrar. En Dev la
  // sincronización está parada, así que lo real no debería haber cambiado;
  // si algo se coló (como pasaba en el iPhone), aquí se deshace.
  function restoreRealSnapshot() {
    var raw = _get(SNAP_KEY);
    if (!raw) return;
    try {
      var snap = JSON.parse(raw).data || {};
      realKeys().forEach(function (k) { if (!(k in snap)) _rem(k); });
      Object.keys(snap).forEach(function (k) { if (snap[k] == null) _rem(k); else _set(k, snap[k]); });
    } catch (e) {}
    _rem(SNAP_KEY);
  }
  function disableDev() {
    if (hoja && hoja.sucia && !window.confirm("Hay cambios sin guardar. ¿Salir y perderlos?")) return;
    restoreRealSnapshot();
    _rem(FLAG);
    reloadPage(false);
  }

  function devPin() { return (window.PIVI_CONFIG && PIVI_CONFIG.devPin) || DEV_PIN; }
  function promptPin() {
    var pin = window.prompt("🛠 Modo Dev — introduce el PIN:");
    if (pin == null) return;
    if (String(pin) === devPin()) enableDev();
    else window.alert("PIN incorrecto.");
  }

  /* gesto secreto: TAPS_NEEDED toques en «Pivi» (portada) */
  var taps = 0, tapTimer = null;
  function onLogoTap(e) {
    e.preventDefault(); e.stopPropagation();
    taps++;
    clearTimeout(tapTimer);
    tapTimer = setTimeout(function () { taps = 0; }, TAP_WINDOW_MS);
    if (taps >= TAPS_NEEDED) { taps = 0; if (window.PIVI_DEV) openMenuOrExit(); else promptPin(); }
  }
  function openMenuOrExit() { openPanel(); } // si ya está en dev, los 5 toques abren el panel

  // Sobre el nombre "Pivi" de la cabecera (ya no hay logo 🎁), y solo en la
  // portada: en el resto de páginas "Pivi" es el enlace a Inicio de siempre
  function attachGesture() {
    var logo = document.querySelector(".app-header .brand");
    if (!logo) return;
    var here = (location.pathname.split("/").pop() || "index.html").toLowerCase();
    if (here !== "index.html") return;
    logo.addEventListener("click", onLogoTap);
  }

  /* ============================================================
     Barra de herramientas (solo en DEV)
     ============================================================ */
  // En los juegos, si el reto está libre se mira al cargar la página
  function rulesChanged() {
    if (document.body.classList.contains("has-tabbar")) refreshGame();
    else reloadPage(true);
  }
  function refreshGame() {
    if (typeof window.renderRewards === "function") { try { window.renderRewards(); } catch (e) {} }
    if (typeof window.updateWheelUI === "function") { try { window.updateWheelUI(); } catch (e) {} }
    if (typeof window.updateWeekendUI === "function") { try { window.updateWeekendUI(); } catch (e) {} }
    if (window.PiviLedger) { try { PiviLedger.render(); PiviLedger.renderStreak(); } catch (e) {} }
  }

  function setPointsDev(v) {
    v = Math.max(0, Number(v) || 0);
    if (typeof window.setPoints === "function") window.setPoints(v);
    else { localStorage.setItem("points", String(v)); }
    if (window.PiviCore) PiviCore.setPointsUI(v);
    refreshGame();
  }
  function addPointsDev(d) {
    var cur = Number(localStorage.getItem("points")) || 0;
    setPointsDev(cur + d);
  }

  // Recargar dejando el panel 🛠 abierto otra vez (solo esta vez: al cambiar
  // de página empieza plegado, para no tapar el juego)
  var REOPEN = "pivi_dev_reabrir";
  var recargando = false;
  function reloadPage(reopen) {
    try { if (reopen) sessionStorage.setItem(REOPEN, "1"); else sessionStorage.removeItem(REOPEN); } catch (e) {}
    recargando = true;
    location.reload();
  }
  function sandboxKeys(pref) {
    var out = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf(SBX + (pref || "")) === 0) out.push(k);
    }
    return out;
  }
  function devToast(t) { if (window.PiviCore && PiviCore.toast) PiviCore.toast(t, 2200); }

  function resetLocks() {
    sandboxKeys("wheel_spin_").concat(sandboxKeys("weekend_")).forEach(_rem);
    reloadPage(true);
  }
  function wipeSandbox() {
    if (!window.confirm("¿Borrar TODO lo de prueba? (no afecta a los datos reales)")) return;
    sandboxKeys().forEach(_rem);
    reloadPage(true);
  }
  function reseedFromReal() {
    if (!window.confirm("¿Volver a copiar los datos REALES a las pruebas? (se borra lo que hayas hecho en pruebas)")) return;
    sandboxKeys().forEach(_rem); // si no, se quedaba mezclado lo viejo de pruebas
    realKeys().forEach(function (k) { _set(SBX + k, _get(k)); });
    reloadPage(true);
  }

  function clearRedeemed() {
    localStorage.setItem("redeemedRewards", "[]");
    localStorage.setItem("pivi_canjes", "[]"); // y sus recuerdos de prueba
    refreshGame();
    try { window.dispatchEvent(new CustomEvent("pivi:canjes")); } catch (e) {}
    devToast("🎁 Todos los premios se pueden volver a canjear (en pruebas)");
  }
  function clearUsedCodes() {
    localStorage.setItem("usedCodes", "[]");
    refreshGame();
    devToast("🏷️ Los códigos se pueden volver a usar (en pruebas)");
  }

  function setSimDay(weekday) {
    // weekday: 0=Dom..6=Sáb, o null para real.
    // Semana de lunes a domingo: "Dom" es el domingo que sigue al sábado
    // (antes saltaba al domingo ANTERIOR y sáb/dom caían en findes distintos).
    if (weekday == null) { _rem(DATE_KEY); reloadPage(true); return; }
    var d = new Date();
    var diff = ((weekday + 6) % 7) - ((d.getDay() + 6) % 7);
    d.setDate(d.getDate() + diff);
    _set(DATE_KEY, d.toISOString());
    reloadPage(true);
  }

  // «🎉 Celebrar»: cada toque enseña una celebración distinta (solo efectos, no toca puntos)
  var celebIdx = 0;
  var CELEBS = [
    ["Canje de premio", function () { PiviCore.celebrateReward("🎁"); }],
    ["Juego con muchos puntos (≥ 7)", function () { PiviCore.celebrate({ points: 8 }); }],
    ["Juego con pocos puntos", function () { PiviCore.celebrate({ points: 3 }); }],
    ["0 puntos (ruleta)", function () { if (PiviCore.sfx) PiviCore.sfx("aww"); }]
  ];
  function previewCelebration() {
    if (!window.PiviCore) return;
    var c = CELEBS[celebIdx++ % CELEBS.length];
    c[1]();
    if (PiviCore.toast) PiviCore.toast("🎉 " + c[0] + " (toca otra vez para la siguiente)", 2200);
  }

  /* ---------- aviso visible en todas las páginas ---------- */
  function markDevUI() {
    if (!document.getElementById("piviDevStyle")) {
      var st = document.createElement("style");
      st.id = "piviDevStyle";
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    // ⭐ -> 🛠 en el marcador: son puntos de PRUEBA
    document.querySelectorAll(".points-chip").forEach(function (chip) {
      chip.title = "Puntos de PRUEBA (modo Dev). Los reales no se tocan.";
      var t = chip.firstChild;
      if (t && t.nodeType === 3) t.nodeValue = t.nodeValue.replace("⭐", "🛠");
    });
    var header = document.querySelector(".app-header");
    if (header && !document.getElementById("piviDevRibbon")) {
      var r = document.createElement("div");
      r.id = "piviDevRibbon";
      r.setAttribute("role", "status");
      r.innerHTML = "<b>🛠 MODO PRUEBAS</b><span>· nada de esto cuenta de verdad</span>";
      var a = document.createElement("button");
      a.type = "button";
      a.textContent = "Panel";
      a.addEventListener("click", openPanel);
      r.appendChild(a);
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = "Salir";
      b.addEventListener("click", disableDev);
      r.appendChild(b);
      header.appendChild(r);
    }
  }

  function toggleBypass(on) {
    window.PIVI_DEV_BYPASS = on;
    _set(BYPASS_KEY, on ? "1" : "0");
    rulesChanged();
  }
  function toggleForce(on) {
    window.PIVI_DEV_FORCE_AVAILABLE = on;
    _set(FORCE_KEY, on ? "1" : "0");
    refreshGame();
  }

  /* ============================================================
     HOJA: la ventana de todo el modo Dev (panel, premios y códigos)
     ------------------------------------------------------------
     En el móvil ocupa la pantalla entera, con la cabecera siempre a la
     vista (cerrar a la izquierda, guardar a la derecha):
     - la página de detrás se queda quieta y la hoja se ajusta al hueco
       que deja el teclado (PiviCore.lockPage);
     - todos los campos van a 16px o más: por debajo, el iPhone hace zoom
       al tocarlos y luego no hay quien vuelva;
     - el gesto de "atrás" cierra la hoja en vez de salir de la página, y
       si hay cambios sin guardar, pregunta.
     Solo hay una abierta: abrir otra sustituye a la anterior.
     ============================================================ */
  var hoja = null, saliendo = false;
  function esMovil() { return !!(window.matchMedia && matchMedia("(max-width: 760px)").matches); }
  function conEntrada() { return !!(history.state && history.state.piviHoja); }
  // una entrada más en el historial, para que "atrás" cierre la hoja. "manual":
  // al volver, el navegador no mueve la página (ya la deja en su sitio lockPage)
  function ponEntrada() {
    if (conEntrada()) return;
    try { history.scrollRestoration = "manual"; history.pushState({ piviHoja: 1 }, ""); } catch (e) {}
  }

  // o: { id, titulo, baja (panel que no llena la pantalla), accion: {id, texto, alTocar}, alCerrar }
  function abrirHoja(o) {
    if (hoja) { if (!puedeCerrar()) return null; quitarHoja(); }
    var ov = document.createElement("div");
    ov.id = o.id;
    ov.className = "pd-ov " + (o.baja ? "pd-baja" : "pd-llena");
    ov.innerHTML = '<section class="pd-hoja" role="dialog" aria-modal="true">' +
      '<header class="pd-cab"><button type="button" class="pd-btn pd-cerrar">Cerrar</button><b class="pd-tit"></b></header>' +
      '<div class="pd-cuerpo"></div></section>';
    ov.querySelector(".pd-hoja").setAttribute("aria-label", o.titulo);
    ov.querySelector(".pd-tit").textContent = o.titulo;
    var accion = null;
    if (o.accion) {
      accion = document.createElement("button");
      accion.type = "button"; accion.id = o.accion.id; accion.className = "pd-btn " + (o.accion.clase || "pd-ok");
      accion.textContent = o.accion.texto;
      accion.addEventListener("click", o.accion.alTocar);
      ov.querySelector(".pd-cab").appendChild(accion);
    }
    ov.querySelector(".pd-cerrar").addEventListener("click", function () { cerrarHoja(false); });
    ov.addEventListener("click", function (e) { if (e.target === ov) cerrarHoja(false); });
    document.body.appendChild(ov);
    // el panel, en el ordenador, es una tarjeta en la esquina: deja usar la página
    var suelta = !!o.baja && !esMovil();
    hoja = {
      el: ov, cuerpo: ov.querySelector(".pd-cuerpo"), accion: accion, sucia: false, alCerrar: o.alCerrar,
      soltar: (!suelta && window.PiviCore && PiviCore.lockPage) ? PiviCore.lockPage(ov) : null,
      cerrar: function (forzar) { return cerrarHoja(forzar); }
    };
    if (!suelta && !saliendo) ponEntrada();
    return hoja;
  }
  function puedeCerrar() {
    return !hoja || !hoja.sucia || window.confirm("Hay cambios sin guardar. ¿Cerrar y perderlos?");
  }
  function quitarHoja() {
    var h = hoja;
    hoja = null;
    if (document.activeElement && h.el.contains(document.activeElement)) document.activeElement.blur(); // cierra el teclado
    h.el.remove();
    if (h.soltar) h.soltar();
    if (h.alCerrar) h.alCerrar();
  }
  function cerrarHoja(forzar) {
    if (!hoja) return true;
    if (!forzar && !puedeCerrar()) return false;
    quitarHoja();
    if (conEntrada()) { saliendo = true; history.back(); setTimeout(function () { saliendo = false; }, 500); }
    return true;
  }
  window.addEventListener("popstate", function () {
    var pedida = saliendo; // la vuelta la hemos pedido nosotros al cerrar
    saliendo = false;
    if (conEntrada()) return;
    if (hoja && hoja.soltar) {
      if (pedida || !puedeCerrar()) { ponEntrada(); return; } // se ha abierto otra, o no quiere perder los cambios
      quitarHoja();
    }
    try { history.scrollRestoration = "auto"; } catch (e) {}
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && hoja) cerrarHoja(false); });
  window.addEventListener("beforeunload", function (e) {
    if (hoja && hoja.sucia && !recargando) { e.preventDefault(); e.returnValue = ""; }
  });

  /* ---------- estilos de todo el modo Dev ---------- */
  var CSS =
    // aviso en la cabecera de todas las páginas
    "html.pivi-dev{scroll-padding-top:calc(112px + var(--safe-top))}" +
    "html.pivi-dev .points-chip{background:repeating-linear-gradient(45deg,#ffd166 0 9px,#f4a261 9px 18px);color:#2a1016}" +
    "html.pivi-dev .page{padding-top:calc(14px + 36px)}" +
    "#piviDevRibbon{position:absolute;left:0;right:0;top:100%;display:flex;align-items:center;justify-content:center;gap:8px;min-height:36px;" +
      "padding:2px 10px;background:repeating-linear-gradient(45deg,#2a1f12 0 12px,#33261a 12px 24px);color:#ffd166;" +
      "font:800 12px/1.2 system-ui,sans-serif;letter-spacing:.2px;white-space:nowrap;box-shadow:0 4px 10px rgba(0,0,0,.18)}" +
    "#piviDevRibbon span{color:#ffe9e2;font-weight:700}" +
    "#piviDevRibbon button{border:none;border-radius:999px;min-height:30px;padding:0 13px;background:#ffd166;color:#2a1016;font:800 12.5px system-ui;cursor:pointer}" +
    "#piviDevFab{position:fixed;left:max(12px,env(safe-area-inset-left,0px));bottom:calc(12px + var(--bottom-ui,0px));z-index:2000;width:46px;height:46px;" +
      "border-radius:50%;border:1px solid #4a3645;background:#1c1622;color:#ffe9e2;font-size:20px;cursor:pointer;box-shadow:0 10px 28px rgba(0,0,0,.45);display:grid;place-items:center}" +
    // el botón flotante tapaba premios y tableros: se usa «Panel», en la cinta. Solo
    // sale con la ventana de inicio de un juego abierta, que deja la cinta detrás
    "body:not(:has(.start-overlay:not(.hidden))) #piviDevFab{display:none}" +
    "@media (max-width:760px){#piviDevRibbon span{display:none}#piviDevRibbon b{margin-right:auto}}" +
    // con una ventana abierta, los avisos y el confeti van por encima
    "html.pivi-dev .fx-canvas{z-index:3100}html.pivi-dev .fx-pop{z-index:3100!important}" +
    "html.pivi-dev:has(.pd-ov) .toast{z-index:3200;bottom:auto;top:calc(70px + var(--safe-top,0px))}" +
    // la hoja
    ".pd-ov{position:fixed;left:0;right:0;top:0;height:100%;z-index:3000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.6);overscroll-behavior:contain}" +
    ".pd-ov,.pd-ov *{touch-action:manipulation}" + // sin zoom al tocar dos veces
    ".pd-ov *{box-sizing:border-box}" +
    ".pd-hoja{display:flex;flex-direction:column;width:min(640px,100%);height:min(900px,100%);overflow:hidden;background:#1c1622;color:#ffe9e2;border:1px solid #4a3645;border-radius:18px;font:600 14px/1.4 system-ui,sans-serif}" +
    ".pd-cab{flex:none;display:flex;align-items:center;gap:10px;padding:10px 12px;background:#191320;border-bottom:1px solid #3c2e39}" +
    ".pd-tit{flex:1;min-width:0;font-size:16px;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".pd-cuerpo{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:14px 14px calc(22px + env(safe-area-inset-bottom,0px))}" +
    ".pd-baja .pd-hoja{width:340px;height:auto;max-height:100%}" +
    // botones y campos: al menos 44px de alto y 16px de letra
    ".pd-btn{appearance:none;border:none;border-radius:11px;min-height:44px;padding:8px 14px;font:700 14px/1.25 system-ui,sans-serif;cursor:pointer;background:#322530;color:#ffe9e2}" +
    ".pd-btn:active{filter:brightness(1.25)}.pd-btn:focus-visible{outline:2px solid #ffb4a2;outline-offset:2px}" +
    ".pd-btn:disabled{opacity:.55;cursor:default}" +
    ".pd-ok{background:#8ac926;color:#0f2a0a}.pd-ok:disabled{background:#322530;color:#ffe9e2}" +
    ".pd-rosa{background:#ffc8dd;color:#3a1f25}.pd-azul{background:#a0c4ff;color:#0d1b33}.pd-rojo{background:#ff7d8c;color:#2a1016}" +
    ".pd-btn.on{background:#ff8598;color:#2a1016}" +
    ".pd-ancho{width:100%}" +
    ".pd-in{display:block;width:100%;min-width:0;min-height:44px;margin:0;padding:9px 11px;border-radius:11px;border:1px solid #4a3645;background:#251d24;color:#fff;font:600 16px/1.35 system-ui,sans-serif;-webkit-appearance:none;appearance:none}" +
    ".pd-in:focus{outline:none;border-color:#ff8598;box-shadow:0 0 0 2px rgba(255,133,152,.35)}" +
    ".pd-in::placeholder{color:#8d7683;font-weight:500}" +
    ".pd-in.mal{border-color:#ff7d8c;background:#3a1f25}" +
    "textarea.pd-in{min-height:120px;resize:vertical;font-weight:500}" +
    ".pd-in[type=number]{-moz-appearance:textfield}.pd-in[type=number]::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}" +
    ".pd-num{text-align:center;padding-left:4px;padding-right:4px}" +
    ".pd-sec{margin:20px 0 8px;color:#c3a7b3;font-weight:800;font-size:13px;letter-spacing:.2px}.pd-sec:first-child{margin-top:0}" +
    ".pd-sec b{color:#ffb4a2}" +
    ".pd-nota{margin:6px 0 0;font-size:12.5px;font-weight:600;color:#c3a7b3}" +
    ".pd-aviso{margin:0 0 16px;padding:10px 12px;border-radius:12px;background:#3a1f25;color:#ffc8dd;font-weight:700;font-size:13px}" +
    ".pd-aviso.ok{background:#251d24;color:#caffbf}" +
    ".pd-fila{display:flex;gap:8px;align-items:center}.pd-fila>.pd-btn,.pd-fila>.pd-in{flex:1 1 0}.pd-fila+.pd-fila{margin-top:8px}" +
    ".pd-rej{display:grid;gap:8px}.pd-c2{grid-template-columns:repeat(2,minmax(0,1fr))}.pd-c3{grid-template-columns:repeat(3,minmax(0,1fr))}.pd-c4{grid-template-columns:repeat(4,minmax(0,1fr))}" +
    ".pd-rej .pd-btn{padding-left:6px;padding-right:6px}" +
    ".pd-check{display:flex;align-items:center;gap:12px;min-height:44px;cursor:pointer}" +
    ".pd-check input{flex:none;width:22px;height:22px;margin:0;accent-color:#ff8598}" +
    ".pd-cod{display:grid;grid-template-columns:minmax(0,1fr) 68px 44px;gap:8px;margin-bottom:8px}" +
    "@media (max-width:760px){" +
      ".pd-ov{align-items:stretch;padding:0}" +
      ".pd-hoja,.pd-baja .pd-hoja{width:100%}" +
      ".pd-llena .pd-hoja{height:100%;border:0;border-radius:0}" +
      ".pd-llena .pd-cab{padding-top:calc(8px + env(safe-area-inset-top,0px));padding-bottom:8px}" +
      // el panel deja ver arriba el marcador de puntos
      ".pd-baja{align-items:flex-end;padding-top:calc(112px + env(safe-area-inset-top,0px));background:rgba(0,0,0,.35)}" +
      ".pd-baja .pd-hoja{border-width:1px 0 0;border-radius:20px 20px 0 0}" +
      // con la página parada, la cabecera se queda donde estaba
      "html.pivi-dev.page-locked .app-header{position:relative;top:var(--lock-y,0px)}" +
    "}" +
    "@media (min-width:761px){.pd-baja{align-items:flex-end;justify-content:flex-start;background:none;pointer-events:none}.pd-baja .pd-hoja{pointer-events:auto;box-shadow:0 14px 40px rgba(0,0,0,.5)}}";

  /* ---------- panel 🛠 ---------- */
  function buildFab() {
    if (document.getElementById("piviDevFab")) return;
    var fab = document.createElement("button");
    fab.id = "piviDevFab";
    fab.type = "button";
    fab.textContent = "🛠";
    fab.title = "Abrir panel Dev";
    fab.setAttribute("aria-label", "Abrir panel Dev");
    fab.addEventListener("click", openPanel);
    document.body.appendChild(fab);
  }

  function openPanel() {
    if (document.getElementById("piviDevBar")) return;
    var h = abrirHoja({ id: "piviDevBar", titulo: "🛠 Modo Dev", baja: true, accion: { id: "devSalir", texto: "Salir", clase: "pd-rojo", alTocar: disableDev } });
    if (!h) return;

    var simIso = _get(DATE_KEY);
    var sim = simIso ? new Date(simIso) : null;
    if (sim && isNaN(sim.getTime())) sim = null;
    var simLabel = sim ? sim.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "short" }) : "hoy de verdad";

    h.cuerpo.innerHTML =
      section("De verdad (en todos los móviles)") +
      '<div class="pd-rej">' +
        act("gestor", "🎁 Gestor de premios", "pd-rosa") +
        act("content", "📦 Códigos, ruleta y PIN", "pd-azul") +
      '</div>' +

      section('Puntos de prueba: <b id="devPtsAhora"></b>') +
      '<div class="pd-fila">' +
        '<input id="devPts" class="pd-in" type="number" inputmode="numeric" min="0" placeholder="Poner a…" aria-label="Puntos de prueba">' +
        act("setpts", "Fijar", "on") +
      '</div>' +
      '<div class="pd-fila">' + act("m10", "−10") + act("p10", "+10") + act("p100", "+100") + '</div>' +
      '<p class="pd-nota">🔒 Puntos reales: <b>' + (Number(_get("points")) || 0) + '</b>. No se tocan mientras estés aquí.</p>' +

      section("Reglas") +
      check("devBypass", "Saltar reglas (ruleta y retos libres)", window.PIVI_DEV_BYPASS) +
      check("devForce", "Todos los premios disponibles", window.PIVI_DEV_FORCE_AVAILABLE) +

      section("Día simulado: <b>" + simLabel + "</b>") +
      '<div class="pd-rej pd-c4">' +
        [["Lun", 1], ["Mar", 2], ["Mié", 3], ["Jue", 4], ["Vie", 5], ["Sáb", 6], ["Dom", 0]].map(function (d) {
          return dayBtn(d[0], d[1], !!sim && sim.getDay() === d[1]);
        }).join("") + dayBtn("Hoy", "real", !sim) +
      '</div>' +

      section("Datos de prueba") +
      '<div class="pd-rej pd-c2">' +
        act("clearRedeemed", "Vaciar canjeados") + act("clearCodes", "Reusar códigos") +
        act("resetLocks", "Repetir ruleta y retos") + act("celebrate", "🎉 Celebrar") +
        act("reseed", "Copiar los reales") + act("wipe", "Borrar pruebas", "pd-rojo") +
      '</div>' +
      '<p class="pd-nota">Lo que hagas en modo Dev no cuenta: solo «Gestor de premios» y «Códigos, ruleta y PIN» cambian cosas de verdad.</p>';
    pintarPuntos();

    var ACCIONES = {
      content: openContentEditor, gestor: openGestor, setpts: fijar,
      p10: function () { addPointsDev(10); }, m10: function () { addPointsDev(-10); }, p100: function () { addPointsDev(100); },
      clearRedeemed: clearRedeemed, clearCodes: clearUsedCodes, celebrate: previewCelebration,
      resetLocks: resetLocks, reseed: reseedFromReal, wipe: wipeSandbox
    };
    function fijar() {
      var i = document.getElementById("devPts");
      if (i.value.trim() === "") { i.focus(); return; }
      setPointsDev(i.value); i.value = ""; i.blur();
    }
    h.cuerpo.addEventListener("click", function (e) {
      var b = e.target.closest("[data-act],[data-day]");
      if (!b) return;
      if (b.hasAttribute("data-day")) {
        var dv = b.getAttribute("data-day");
        setSimDay(dv === "real" ? null : Number(dv));
        return;
      }
      ACCIONES[b.getAttribute("data-act")]();
      pintarPuntos();
    });
    h.cuerpo.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.id === "devPts") { fijar(); pintarPuntos(); } });
    h.cuerpo.addEventListener("change", function (e) {
      if (e.target.id === "devBypass") toggleBypass(e.target.checked);
      else if (e.target.id === "devForce") toggleForce(e.target.checked);
    });
  }
  function pintarPuntos() {
    var el = document.getElementById("devPtsAhora");
    if (el) el.textContent = String(Number(localStorage.getItem("points")) || 0);
  }

  function section(t) { return '<div class="pd-sec">' + t + '</div>'; }
  function act(name, label, cls) { return '<button type="button" class="pd-btn ' + (cls || "") + '" data-act="' + name + '">' + label + '</button>'; }
  function dayBtn(label, n, on) { return '<button type="button" class="pd-btn' + (on ? " on" : "") + '" data-day="' + n + '">' + label + '</button>'; }
  function check(id, label, on) {
    return '<label class="pd-check"><input type="checkbox" id="' + id + '"' + (on ? " checked" : "") + '><span>' + label + '</span></label>';
  }

  /* ============================================================
     🎁 Gestor de premios: vive en pivi-gestor.js y se carga al abrirlo
     (con pivi-premios.js si la página no lo tenía).
     ============================================================ */
  function loadScript(src) {
    return new Promise(function (ok, ko) {
      var sc = document.createElement("script");
      sc.src = src; sc.onload = ok; sc.onerror = function () { ko(new Error("no se pudo cargar " + src)); };
      document.head.appendChild(sc);
    });
  }
  var abriendo = false;
  function openGestor() {
    if (window.PiviGestor) { PiviGestor.open(); return; }
    if (abriendo) return; // dos toques seguidos: se carga una sola vez
    abriendo = true;
    (window.PiviPremios ? Promise.resolve() : loadScript("pivi-premios.js?v=3"))
      .then(function () { return loadScript("pivi-gestor.js?v=3"); })
      .then(function () { if (window.PiviGestor) PiviGestor.open(); })
      .catch(function (e) { window.alert("No se ha podido abrir el gestor de premios: " + e.message); })
      .then(function () { abriendo = false; });
  }

  /* ============================================================
     Editor de códigos, ruleta y PIN
     Lee la nube al abrirse y guarda en ella (pivi_content) vía PiviContent.
     ============================================================ */
  function openContentEditor() {
    if (document.getElementById("piviContentEditor") || !window.PiviContent) return;
    var hasCloud = !!PiviContent.hasCloud, guardando = false;
    var h = abrirHoja({ id: "piviContentEditor", titulo: "📦 Códigos", accion: { id: "ceSave", texto: "Guardar", alTocar: guardar } });
    if (!h) return;
    h.accion.disabled = true;

    function cargar() {
      h.cuerpo.innerHTML = '<p class="pd-nota">Cargando lo que hay en la nube…</p>';
      PiviContent.refresh().then(pintar, function (e) {
        if (hoja !== h) return;
        h.cuerpo.innerHTML = '<div class="pd-aviso"></div><button type="button" class="pd-btn pd-ancho">↻ Reintentar</button>';
        h.cuerpo.firstChild.textContent = "No se ha podido leer la nube (" + e.message + "). Sin eso no se puede editar: se podría pisar lo bueno con una copia vieja.";
        h.cuerpo.lastChild.onclick = cargar;
      });
    }
    function sucio() { h.sucia = true; h.accion.disabled = false; h.accion.textContent = "Guardar"; }

    function filaCodigo(k, v) {
      var f = document.createElement("div");
      f.className = "pd-cod";
      f.innerHTML = '<input class="pd-in ce-k" placeholder="CÓDIGO" aria-label="Código" maxlength="30" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false">' +
        '<input class="pd-in pd-num ce-v" type="number" inputmode="numeric" min="1" placeholder="pts" aria-label="Puntos">' +
        '<button type="button" class="pd-btn" aria-label="Quitar código" style="padding:0">✕</button>';
      f.children[0].value = k;
      f.children[1].value = v;
      f.children[2].onclick = function () { f.remove(); sucio(); };
      return f;
    }
    function pintar() {
      if (hoja !== h) return;
      var cur = PiviContent.current();
      h.cuerpo.innerHTML =
        '<div class="pd-aviso' + (hasCloud ? "" : " ok") + '">' + (hasCloud
          ? "⚠️ Esto es de verdad: al guardar cambia en todos los móviles."
          : "Sin nube configurada: el cambio solo vale en esta sesión.") + '</div>' +
        section("🎡 Ruleta: los 8 números") + '<div class="pd-rej pd-c4" id="ceRuleta"></div>' +
        section("🛠 PIN del modo Dev") + '<input id="cePin" class="pd-in" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="PIN del modo Dev">' +
        section("🏷️ Códigos y puntos que dan") +
        '<button type="button" class="pd-btn pd-ok pd-ancho" id="ceNuevo" style="margin-bottom:10px">＋ Nuevo código</button><div id="ceCodigos"></div>';
      var rul = document.getElementById("ceRuleta");
      for (var i = 0; i < 8; i++) {
        var n = document.createElement("input");
        n.className = "pd-in pd-num"; n.type = "number"; n.inputMode = "numeric"; n.min = "0"; n.max = "100";
        n.setAttribute("aria-label", "Casilla " + (i + 1));
        n.value = (cur.ruleta || [])[i] == null ? "" : cur.ruleta[i];
        rul.appendChild(n);
      }
      document.getElementById("cePin").value = cur.devPin || "";
      var lista = document.getElementById("ceCodigos");
      Object.keys(cur.codigos || {}).forEach(function (k) { lista.appendChild(filaCodigo(k, cur.codigos[k])); });
      document.getElementById("ceNuevo").onclick = function () {
        var f = filaCodigo("", "");
        lista.insertBefore(f, lista.firstChild);
        f.children[0].focus();
        sucio();
      };
    }
    h.cuerpo.addEventListener("input", function (e) { e.target.classList.remove("mal"); sucio(); });

    // marca el campo que está mal y lo enseña
    function falla(campo, msg) {
      window.alert(msg + "\n\nNo se ha guardado nada.");
      campo.classList.add("mal");
      campo.scrollIntoView({ block: "center" });
    }
    function entero(campo, min, max) {
      var n = campo.value.trim() === "" ? NaN : Number(campo.value);
      return Number.isInteger(n) && n >= min && n <= max ? n : null;
    }
    function guardar() {
      if (guardando || h.accion.disabled) return;
      var ruleta = [], nums = document.getElementById("ceRuleta").children, i;
      for (i = 0; i < nums.length; i++) {
        var x = entero(nums[i], 0, 100);
        if (x === null) return falla(nums[i], "La casilla " + (i + 1) + " de la ruleta tiene que ser un número entero de 0 a 100.");
        ruleta.push(x);
      }
      var pinEl = document.getElementById("cePin"), pin = pinEl.value.trim();
      if (!pin) return falla(pinEl, "El PIN no puede quedarse vacío.");
      var codigos = {}, vistos = {}, filas = document.getElementById("ceCodigos").children;
      for (i = 0; i < filas.length; i++) {
        var kEl = filas[i].children[0], vEl = filas[i].children[1], k = kEl.value.trim().toUpperCase();
        if (!k && !vEl.value.trim()) continue; // fila nueva sin rellenar
        var norm = k.replace(/[\s-]/g, ""); // así se comparan al canjearlos
        if (!norm) return falla(kEl, "Falta escribir un código.");
        if (vistos[norm]) return falla(kEl, "El código " + k + " está repetido.");
        var v = entero(vEl, 1, 1000);
        if (v === null) return falla(vEl, "Los puntos de " + k + " tienen que ser un número entero de 1 a 1000.");
        vistos[norm] = 1; codigos[k] = v;
      }
      if (hasCloud && !window.confirm("Vas a cambiar los códigos, la ruleta y el PIN de verdad, en todos los móviles.\n\n¿Guardar?")) return;
      guardando = true; h.accion.disabled = true; h.accion.textContent = "Guardando…";
      // solo estos campos: el catálogo de premios lo guarda el gestor (save mezcla con la nube)
      PiviContent.save({ codigos: codigos, ruleta: ruleta, devPin: pin }).then(function () {
        h.sucia = false; h.accion.textContent = "✓ Guardado";
        devToast("📦 Guardado en todos los móviles");
      }).catch(function (err) {
        if (!hasCloud) { h.sucia = false; h.accion.textContent = "✓ Aplicado"; return; }
        h.accion.disabled = false; h.accion.textContent = "Guardar";
        window.alert("No se ha podido guardar: " + err.message + "\n\nNo se ha perdido nada: prueba otra vez.");
      }).then(function () { guardando = false; });
    }
    cargar();
  }

  /* ---------- arranque ---------- */
  function boot() {
    attachGesture();
    if (window.PIVI_DEV) { markDevUI(); buildFab(); }
    var reopen = false;
    try { reopen = sessionStorage.getItem(REOPEN) === "1"; sessionStorage.removeItem(REOPEN); } catch (e) {}
    if (window.PIVI_DEV && reopen) openPanel();
    else if (conEntrada()) history.back(); // resto de una hoja abierta antes de recargar
    if (SANDBOX_FAILED) {
      setTimeout(function () {
        window.alert("🛠 El modo pruebas no puede aislar los datos en este navegador, así que se ha desactivado.\n\nNo se ha tocado nada real: estás en modo normal.");
      }, 300);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.PiviDev = { enable: enableDev, disable: disableDev, restoreReal: restoreRealSnapshot, openGestor: openGestor, hoja: abrirHoja, isOn: function () { return !!window.PIVI_DEV; } };
})();
