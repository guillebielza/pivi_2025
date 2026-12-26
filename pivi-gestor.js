/* ============================================================
   pivi-gestor.js — 🎁 Gestor de premios (solo modo Dev)
   ------------------------------------------------------------
   Se carga al abrirlo desde el panel 🛠 (o desde Premios en modo Dev).
   La ventana (cabecera, teclado, "atrás", estilos .pd-*) es la hoja
   común del modo Dev: PiviDev.hoja, en pivi-dev.js.
   - Añadir, editar, poner "próximamente" (pausar) o retirar premios.
   - Cada premio va en un NIVEL; su precio es el del nivel. Cambiar el
     precio de un nivel cambia el de todos sus premios.
   - Al abrirse lee SIEMPRE la nube: si no puede, no deja editar (se
     pisaría el catálogo bueno con una copia vieja).
   - Guardar escribe el catálogo COMPLETO en la nube (pivi_content) y
     llega a todos los móviles. Los ids nunca se reutilizan: un premio
     se retira, no se borra (salvo uno nuevo que aún no se ha guardado).
   - Copia de seguridad: descargar / restaurar el catálogo en JSON.
   Lo ya canjeado no cambia: Recuerdos guarda su propia "foto".
   ============================================================ */
(function () {
  "use strict";
  if (window.PiviGestor) return;

  var TIPOS = [{ id: "Experiencia", label: "✨ Experiencia" }, { id: "Regalo", label: "🎁 Regalo" }];
  var ESTADOS = [
    { id: "disponible", label: "Disponible", tab: "Disponibles", hint: "Se ve en Premios y se puede canjear." },
    { id: "proximamente", label: "Próximo", tab: "Próximos", hint: "Aún no se puede canjear: cuenta como «sorpresa en camino»." },
    { id: "retirado", label: "Retirado", tab: "Retirados", hint: "No se ve en ningún sitio (sus recuerdos se quedan)." }
  ];
  var PASO = 5; // lo que suman y restan los botones − y + del precio

  var items = [], levels = [], tab = "disponible", openId = null, hoja = null, guardando = false;

  /* ---------- utilidades ---------- */
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") e.textContent = attrs[k];
      else if (k.indexOf("on") === 0) e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return e;
  }
  function btn(txt, cls, fn) { return el("button", { type: "button", "class": "pd-btn " + (cls || ""), onclick: fn }, [txt]); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function toast(t, ms) { if (window.PiviCore && PiviCore.toast) PiviCore.toast(t, ms || 2400); }
  function $(id) { return document.getElementById(id); }
  function splitHist(h) {
    h = h || "";
    var i = h.indexOf("—");
    return i >= 0 ? { nombre: h.slice(0, i).trim(), detalle: h.slice(i + 1).trim() } : { nombre: h.trim(), detalle: "" };
  }
  function estadoDe(r) { return r.retirado ? "retirado" : (r.disponible === false ? "proximamente" : "disponible"); }
  function setEstado(r, e) { r.retirado = e === "retirado"; r.disponible = e === "disponible"; }
  function estadoInfo(id) { return ESTADOS.filter(function (e) { return e.id === id; })[0]; }
  function levelById(id) { for (var i = 0; i < levels.length; i++) if (levels[i].id === id) return levels[i]; return levels[0]; }
  function timesRedeemed(id) { return (window.PiviPremios && PiviPremios.timesRedeemed) ? PiviPremios.timesRedeemed(id) : 0; }
  function markDirty() {
    if (!hoja) return;
    hoja.sucia = true;
    if (!guardando) { hoja.accion.disabled = false; hoja.accion.textContent = "Guardar"; }
  }

  /* ---------- datos ---------- */
  // con los niveles que hay en el gestor (una copia restaurada trae los suyos)
  function nivelDe(r) {
    var i, c = Number(r.coste) || 0, best = levels[0];
    for (i = 0; i < levels.length; i++) if (levels[i].id === r.nivel) return levels[i];
    levels.slice().sort(function (a, b) { return a.coste - b.coste; }).forEach(function (n) { if (n.coste <= c) best = n; });
    return best;
  }
  function normalize(list) {
    return (list || []).filter(function (r) { return r && r.id != null; }).map(function (r) {
      var n = clone(r);
      n.id = Number(n.id);
      n.tipo = n.tipo === "Regalo" ? "Regalo" : "Experiencia";
      n.textoBoton = n.textoBoton || "🎁";
      n.nivel = nivelDe(n).id;
      n.disponible = n.disponible !== false;
      n.retirado = !!n.retirado;
      n.repetible = !!n.repetible;
      n.mensajePopup = n.mensajePopup || "";
      n.mensajeHistorico = n.mensajeHistorico || "";
      return n;
    }).sort(function (a, b) { return a.id - b.id; });
  }
  function loadData() {
    var P = window.PiviPremios, C = window.PiviContent;
    return (C && C.refresh ? C.refresh() : Promise.resolve())
      .then(function () { return P.load(); })
      .then(function () {
        levels = clone(P.niveles());
        items = normalize(P.allWithRetired());
      });
  }

  /* ---------- pintar ---------- */
  function sec(t) { return el("div", { "class": "pd-sec", text: t }); }
  function nota(t) { return el("p", { "class": "pd-nota", text: t }); }
  // botones de elegir uno (en vez de un desplegable): lo elegido, en rosa
  function elegir(opts, valor, cols, fn) {
    var box = el("div", { "class": "pd-rej pd-c" + cols, role: "group" });
    opts.forEach(function (o) {
      var b = btn(o.label, o.id === valor ? "on" : "", function () {
        Array.prototype.forEach.call(box.children, function (x) { x.classList.remove("on"); x.setAttribute("aria-pressed", "false"); });
        b.classList.add("on"); b.setAttribute("aria-pressed", "true");
        fn(o.id);
      });
      b.setAttribute("aria-pressed", o.id === valor ? "true" : "false");
      box.appendChild(b);
    });
    return box;
  }

  function render() {
    var body = hoja.cuerpo;
    body.innerHTML = "";
    var hasCloud = !!(window.PiviContent && PiviContent.hasCloud);
    body.appendChild(el("div", { "class": "pd-aviso" + (hasCloud ? "" : " ok"), text: hasCloud
      ? "⚠️ Esto es de verdad: al guardar cambian los premios en todos los móviles."
      : "Sin nube en este navegador: los cambios solo valen en esta sesión." }));

    body.appendChild(sec("🏷️ Precio de cada nivel (vale para todos sus premios)"));
    levels.forEach(function (lv) { body.appendChild(levelRow(lv)); });

    body.appendChild(sec("🎁 Premios"));
    body.appendChild(el("div", { id: "pgTabs", "class": "pd-rej pd-c3" }));
    var nuevo = btn("＋ Nuevo premio", "pd-ok pd-ancho", addNew);
    nuevo.style.margin = "8px 0 12px";
    body.appendChild(nuevo);
    body.appendChild(el("div", { id: "pgList" }));

    body.appendChild(sec("💾 Copia de seguridad"));
    body.appendChild(el("div", { "class": "pd-rej pd-c2" }, [btn("⬇️ Descargar", "", download), btn("⬆️ Restaurar", "", restore)]));
    renderList();
  }

  function levelRow(lv) {
    var emoji = el("input", { "class": "pd-in pd-num", maxlength: "8", "aria-label": "Emoji del nivel" });
    emoji.value = lv.emoji || "";
    emoji.addEventListener("input", function () { lv.emoji = emoji.value.trim(); markDirty(); renderList(); });
    var nombre = el("input", { "class": "pd-in", "aria-label": "Nombre del nivel" });
    nombre.value = lv.nombre || "";
    nombre.addEventListener("input", function () { lv.nombre = nombre.value.trim(); markDirty(); renderList(); });
    var coste = el("input", { "class": "pd-in pd-num", type: "number", min: "1", step: "1", inputmode: "numeric", "aria-label": "Precio de " + lv.nombre });
    coste.value = lv.coste;
    coste.addEventListener("input", function () { lv.coste = Math.round(Number(coste.value)) || 0; markDirty(); renderList(); });
    coste.addEventListener("keydown", function (e) { if (e.key === "Enter") coste.blur(); });
    function mover(d) { return function () { lv.coste = Math.max(1, (Number(lv.coste) || 0) + d); coste.value = lv.coste; markDirty(); renderList(); }; }
    var menos = btn("−", "", mover(-PASO)), mas = btn("＋", "", mover(PASO));
    menos.setAttribute("aria-label", "Bajar " + PASO + " puntos"); mas.setAttribute("aria-label", "Subir " + PASO + " puntos");
    return el("div", { "class": "pg-nivel" }, [emoji, nombre, menos, coste, mas]);
  }

  function renderTabs() {
    var box = $("pgTabs");
    box.innerHTML = "";
    ESTADOS.forEach(function (e) {
      var n = items.filter(function (r) { return estadoDe(r) === e.id; }).length;
      var b = btn(e.tab + " (" + n + ")", tab === e.id ? "on" : "", function () { tab = e.id; openId = null; renderList(); });
      b.style.cssText = "font-size:12.5px;padding:8px 2px;letter-spacing:-.1px";
      box.appendChild(b);
    });
  }
  function renderList() {
    var box = $("pgList");
    if (!box) return;
    renderTabs();
    box.innerHTML = "";
    var list = items.filter(function (r) { return estadoDe(r) === tab; });
    if (!list.length) box.appendChild(el("div", { "class": "pg-vacio", text: "No hay premios aquí." }));
    list.forEach(function (r) { box.appendChild(row(r)); });
  }
  // el premio abierto, arriba del todo de lo que se ve
  function goTo(id) {
    var r = $("pgItem" + id), sc = hoja.cuerpo;
    if (r) sc.scrollTop += r.getBoundingClientRect().top - sc.getBoundingClientRect().top - 8;
  }

  function headText(r) {
    var veces = timesRedeemed(r.id);
    return (r.tipo === "Regalo" ? "Regalo" : "Experiencia") + " · " + (levelById(r.nivel).nombre || "")
      + (r.repetible ? " · 🔁" : "") + (veces ? " · ✓ canjeado" + (veces > 1 ? " ×" + veces : "") : "");
  }
  function fillHead(head, r) {
    head.querySelector(".pg-emoji").textContent = r.textoBoton || "🎁";
    head.querySelector("b").textContent = splitHist(r.mensajeHistorico).nombre || (r._nuevo ? "Premio nuevo" : "Sin nombre (#" + r.id + ")");
    head.querySelector(".pg-sub").textContent = headText(r);
    head.querySelector(".pg-pts").textContent = levelById(r.nivel).coste + " pts";
  }
  function row(r) {
    var abierto = openId === r.id;
    var head = el("button", {
      type: "button", "class": "pg-cab", "aria-expanded": abierto ? "true" : "false",
      onclick: function () { openId = abierto ? null : r.id; renderList(); goTo(r.id); }
    }, [
      el("span", { "class": "pg-emoji" }),
      el("span", { "class": "pg-txt" }, [el("b"), el("span", { "class": "pg-sub" })]),
      el("span", { "class": "pg-pts" }),
      el("span", { "class": "pg-fl", text: abierto ? "▴" : "▾" })
    ]);
    fillHead(head, r);
    return el("div", { id: "pgItem" + r.id, "class": "pg-item" + (abierto ? " on" : "") }, [head, abierto ? form(r, head) : null]);
  }

  function field(label, input, hint) {
    return el("div", { "class": "pg-campo" }, [
      el("label", {}, [el("span", { "class": "pg-lbl", text: label }), input]),
      hint ? nota(hint) : null
    ]);
  }
  function group(label, box, hint) { // como field, pero con botones dentro (sin <label>)
    return el("div", { "class": "pg-campo" }, [el("span", { "class": "pg-lbl", text: label }), box, hint || null]);
  }

  function form(r, head) {
    var h = splitHist(r.mensajeHistorico);
    function cambio() { markDirty(); fillHead(head, r); }

    var emoji = el("input", { "class": "pd-in pd-num", maxlength: "16" });
    emoji.value = r.textoBoton;
    emoji.addEventListener("input", function () { r.textoBoton = emoji.value.trim(); cambio(); });

    var nombre = el("input", { "class": "pd-in", placeholder: "Cena en Pai Pai", enterkeyhint: "done" });
    nombre.value = h.nombre;
    var detalle = el("input", { "class": "pd-in", placeholder: "experiencia gastronómica disfrutada 🍽️", enterkeyhint: "done" });
    detalle.value = h.detalle;
    function syncHist() {
      var n = nombre.value.trim(), d = detalle.value.trim();
      r.mensajeHistorico = d ? n + " — " + d : n;
      cambio();
    }
    [nombre, detalle].forEach(function (i) {
      i.addEventListener("input", syncHist);
      i.addEventListener("keydown", function (e) { if (e.key === "Enter") i.blur(); }); // cierra el teclado
    });

    var popup = el("textarea", { "class": "pd-in", placeholder: "¡Planazo desbloqueado! …" });
    popup.value = r.mensajePopup;
    popup.addEventListener("input", function () { r.mensajePopup = popup.value; cambio(); });

    var rep = el("input", { type: "checkbox" });
    rep.checked = !!r.repetible;
    rep.addEventListener("change", function () { r.repetible = rep.checked; cambio(); });

    var niveles = levels.map(function (lv) { return { id: lv.id, label: (lv.emoji || "") + " " + lv.nombre + " · " + lv.coste + " pts" }; });
    var f = el("div", { "class": "pg-form" }, [
      group("Precio", elegir(niveles, r.nivel, 2, function (v) { r.nivel = v; cambio(); }),
        nota("El precio es el de su nivel. Para cambiar lo que vale un nivel, arriba del todo.")),
      group("Estado", elegir(ESTADOS, estadoDe(r), 3, function (v) {
        if (v === estadoDe(r)) return;
        setEstado(r, v); markDirty();
        tab = v; renderList(); goTo(r.id); // se va a su pestaña, y nosotros con él
        toast("Pasa a «" + estadoInfo(v).tab + "»");
      }), nota(estadoInfo(estadoDe(r)).hint)),
      el("div", { "class": "pg-emo" }, [field("Emoji", emoji), field("Nombre (se revela al canjear)", nombre)]),
      group("Tipo", elegir(TIPOS, r.tipo, 2, function (v) { r.tipo = v; cambio(); })),
      field("Mensaje al canjear", popup),
      field("Texto para Recuerdos", detalle, "Sale bajo el nombre en Recuerdos."),
      el("label", { "class": "pd-check" }, [rep, el("span", { text: "🔁 Se puede canjear varias veces" })])
    ]);
    var veces = timesRedeemed(r.id);
    if (veces) f.appendChild(nota("✓ Ya canjeado " + (veces > 1 ? veces + " veces" : "una vez") + ". Editarlo no cambia sus recuerdos."
      + (r.repetible ? "" : " Como no es repetible, ya no sale en Premios.")));
    if (r._nuevo) {
      f.appendChild(btn("🗑 Descartar este premio nuevo", "pd-ancho", function () {
        if (!r._nuevo) return; // se ha guardado mientras tanto: ya solo se puede retirar
        items = items.filter(function (x) { return x !== r; });
        openId = null; markDirty(); renderList();
      }));
    }
    return f;
  }

  /* ---------- acciones ---------- */
  function addNew() {
    var max = items.reduce(function (m, r) { return Math.max(m, r.id); }, 0);
    var r = { id: max + 1, tipo: "Experiencia", textoBoton: "🎁", nivel: levels[0].id,
              disponible: true, retirado: false, repetible: false, mensajePopup: "", mensajeHistorico: "", _nuevo: true };
    items.push(r);
    tab = "disponible"; openId = r.id; markDirty(); renderList(); goTo(r.id);
  }

  // lo que falta por rellenar: { msg, id (premio, si es de uno) }
  function problems() {
    var out = [];
    levels.forEach(function (lv) {
      if (!lv.nombre) out.push({ msg: "Un nivel no tiene nombre." });
      if (!(lv.coste > 0)) out.push({ msg: "El nivel «" + (lv.nombre || "?") + "» necesita un precio mayor que 0." });
    });
    items.forEach(function (r) {
      if (estadoDe(r) !== "disponible") return;
      var n = splitHist(r.mensajeHistorico).nombre;
      var who = n || (r._nuevo ? "Premio nuevo" : "#" + r.id);
      if (!r.textoBoton) out.push({ id: r.id, msg: "«" + who + "»: falta el emoji." });
      if (!n) out.push({ id: r.id, msg: "«" + who + "»: falta el nombre." });
      if (!r.mensajePopup.trim()) out.push({ id: r.id, msg: "«" + who + "»: falta el mensaje al canjear." });
    });
    return out;
  }

  function catalogOut() {
    return items.map(function (r) {
      var lv = levelById(r.nivel);
      var o = { id: r.id, tipo: r.tipo, textoBoton: r.textoBoton, nivel: lv.id, coste: lv.coste,
                disponible: estadoDe(r) === "disponible", mensajePopup: r.mensajePopup, mensajeHistorico: r.mensajeHistorico };
      if (r.repetible) o.repetible = true;
      if (r.retirado) o.retirado = true;
      return o;
    });
  }
  function levelsOut() {
    return levels.map(function (lv) { return { id: lv.id, nombre: lv.nombre, coste: Math.round(Number(lv.coste)) || 0, emoji: lv.emoji || "" }; });
  }

  function save() {
    if (guardando || !hoja || hoja.accion.disabled) return;
    var p = problems();
    if (p.length) {
      window.alert("Antes de guardar:\n\n• " + p.slice(0, 8).map(function (x) { return x.msg; }).join("\n• ") + (p.length > 8 ? "\n…" : ""));
      if (p[0].id != null) { tab = "disponible"; openId = p[0].id; renderList(); goTo(p[0].id); }
      else hoja.cuerpo.scrollTop = 0;
      return;
    }
    if (!window.PiviContent) { window.alert("No se puede guardar: falta PiviContent."); return; }
    var hasCloud = !!PiviContent.hasCloud, h = hoja;
    if (hasCloud && !window.confirm("Vas a cambiar los premios de verdad, en todos los móviles.\n\n¿Guardar?")) return;
    guardando = true;
    h.accion.disabled = true; h.accion.textContent = "Guardando…";
    h.sucia = false; // si se toca algo mientras guarda, markDirty lo vuelve a marcar
    function hecho(txt, aviso) {
      guardando = false;
      items.forEach(function (r) { delete r._nuevo; });
      h.accion.textContent = h.sucia ? "Guardar" : txt;
      h.accion.disabled = !h.sucia;
      toast(aviso);
      if (hoja === h && !h.sucia) renderList(); // (si está escribiendo, no se repinta)
    }
    PiviContent.save({ recompensas: catalogOut(), niveles: levelsOut(), recompensasOverride: {} })
      .then(function () { hecho("✓ Guardado", "🎁 Premios guardados en todos los móviles"); })
      .catch(function (err) {
        if (!hasCloud) { hecho("✓ Aplicado", "🎁 Aplicado solo en esta sesión (sin nube)"); return; }
        guardando = false; h.sucia = true;
        h.accion.disabled = false; h.accion.textContent = "Guardar";
        window.alert("No se ha podido guardar en la nube: " + err.message + (hoja === h ? "\n\nNo se ha perdido nada: sigue abierto para que lo intentes otra vez." : ""));
      });
  }

  function download() {
    var data = { tipo: "pivi-premios", version: 1, fecha: new Date().toISOString(), niveles: levelsOut(), recompensas: catalogOut() };
    var d = new Date(), day = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    var name = "pivi-premios-" + day + ".json", txt = JSON.stringify(data, null, 2);
    // En la app instalada del iPhone, "descargar" abre el archivo a pantalla
    // completa y no hay forma de volver: allí se usa el menú de compartir
    var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (ios && navigator.canShare && window.File) {
      var file = new File([txt], name, { type: "application/json" });
      if (navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file] }).catch(function (e) { if (e.name !== "AbortError") toast("⚠️ No se ha podido: " + e.message, 3200); });
        return;
      }
    }
    var a = el("a", { href: URL.createObjectURL(new Blob([txt], { type: "application/json" })), download: name });
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast("⬇️ Copia descargada");
  }
  function restore() {
    var inp = el("input", { type: "file", accept: "application/json,.json", style: "display:none" });
    inp.addEventListener("change", function () {
      var file = inp.files && inp.files[0];
      inp.remove();
      if (!file) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var d = JSON.parse(rd.result);
          var list = Array.isArray(d) ? d : d.recompensas, ids = {};
          var ok = Array.isArray(list) && list.length && list.every(function (r) {
            var id = r && Number(r.id);
            if (!Number.isInteger(id) || ids[id]) return false;
            return (ids[id] = true);
          });
          if (!ok) throw new Error("no parece una copia de premios");
          if (!hoja) return;
          if (!window.confirm("¿Cargar esta copia (" + list.length + " premios)? Sustituye lo que hay en el gestor; no se guarda hasta que pulses «Guardar».")) return;
          var lvs = (Array.isArray(d.niveles) ? d.niveles : []).filter(function (n) { return n && n.id && Number(n.coste) > 0; });
          if (lvs.length) levels = clone(lvs);
          items = normalize(list);
          tab = "disponible"; openId = null; render(); markDirty();
          hoja.cuerpo.scrollTop = 0;
        } catch (e) { window.alert("No se ha podido leer la copia: " + e.message); }
      };
      rd.readAsText(file);
    });
    document.body.appendChild(inp); inp.click();
  }

  var CSS =
    ".pg-nivel{display:grid;grid-template-columns:44px minmax(0,1fr) 44px 58px 44px;gap:6px;margin-bottom:8px}" +
    ".pg-nivel .pd-btn{padding:0;font-size:20px}" +
    "@media (max-width:350px){.pg-nivel{grid-template-columns:36px minmax(0,1fr) 38px 48px 38px;gap:5px}.pg-nivel .pd-in{padding-left:5px;padding-right:5px}}" +
    ".pg-item{border:1px solid #4a3645;border-radius:14px;margin-bottom:8px;background:#211a23;overflow:hidden}.pg-item.on{border-color:#ff8598}" +
    ".pg-cab{appearance:none;border:0;background:none;color:inherit;font:inherit;text-align:left;display:flex;align-items:center;gap:10px;width:100%;min-height:60px;padding:9px 12px;cursor:pointer}" +
    ".pg-cab:focus-visible{outline:2px solid #ffb4a2;outline-offset:-3px}" +
    ".pg-emoji{flex:none;width:32px;font-size:24px;line-height:1;text-align:center}" +
    ".pg-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}" +
    ".pg-txt b{font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".pg-sub{font-size:12px;color:#c3a7b3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".pg-pts{flex:none;font-size:12.5px;font-weight:800;padding:4px 9px;border-radius:99px;background:#322530;color:#ffc8dd}" +
    ".pg-fl{flex:none;color:#c3a7b3}" +
    ".pg-form{padding:12px;border-top:1px solid #3c2e39}" +
    ".pg-campo{margin-bottom:16px}.pg-campo label{display:block}" +
    ".pg-lbl{display:block;margin-bottom:6px;font-size:13px;font-weight:800;color:#c3a7b3}" +
    ".pg-emo{display:grid;grid-template-columns:64px minmax(0,1fr);gap:8px}" +
    ".pg-form .pd-btn{font-size:13px}" +
    ".pg-form>.pd-ancho{margin-top:8px}" +
    ".pg-vacio{padding:18px;text-align:center;color:#c3a7b3;border:1px dashed #4a3645;border-radius:14px}";

  function open() {
    if (hoja) return;
    if (!$("piviGestorStyle")) document.head.appendChild(el("style", { id: "piviGestorStyle", text: CSS }));
    var h = PiviDev.hoja({ id: "piviGestor", titulo: "🎁 Premios", accion: { id: "pgSave", texto: "Guardar", alTocar: save }, alCerrar: function () { hoja = null; } });
    if (!h) return;
    hoja = h;
    h.accion.disabled = true;
    tab = "disponible"; openId = null;
    cargar(h);
  }
  function cargar(h) {
    h.cuerpo.innerHTML = "";
    h.cuerpo.appendChild(nota("Cargando premios…"));
    loadData().then(function () { if (hoja === h) render(); }).catch(function (e) {
      if (hoja !== h) return;
      h.cuerpo.innerHTML = "";
      h.cuerpo.appendChild(el("div", { "class": "pd-aviso", text: "No se han podido leer los premios de la nube (" + e.message + "). Sin eso no se puede editar: se podría pisar la lista buena con una copia vieja." }));
      h.cuerpo.appendChild(btn("↻ Reintentar", "pd-ancho", function () { cargar(h); }));
    });
  }

  window.PiviGestor = { open: open, close: function (forzar) { if (hoja) hoja.cerrar(forzar); } };
})();
