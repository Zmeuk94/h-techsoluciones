/* Comportamiento del sitio de H-Tech Soluciones: botones de selección, calculadora y formulario.
   Cambia 52XXXXXXXXXX por tu número de WhatsApp (con lada 52, sin + ni espacios). */
(function () {
  var WHATSAPP = "5215667273196";
  var CORREO = "contacto@htechsoluciones.com.mx";
  var PRECIO_USUARIO = 15;
  var reducir = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (id) { return document.getElementById(id); };

  // Medición para Google Ads / Analytics: si instalas Google Tag Manager o gtag,
  // estos eventos ("lead_form", "whatsapp_click") quedan listos para usarse como conversiones.
  window.dataLayer = window.dataLayer || [];
  function medir(evento, datos) {
    var o = { event: evento };
    for (var k in datos) o[k] = datos[k];
    window.dataLayer.push(o);
    if (typeof window.gtag === "function") window.gtag("event", evento, datos || {});
  }

  // Mantiene la dirección limpia: h-techsoluciones.com, sin #inicio ni otros #
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  document.addEventListener("click", function (ev) {
    var wa = ev.target.closest && ev.target.closest('a[href^="https://wa.me/"]');
    if (wa) medir("whatsapp_click", { ubicacion: wa.id || wa.className });

    var a = ev.target.closest && ev.target.closest('a[href^="#"]');
    if (!a) return;
    var id = a.getAttribute("href").slice(1);
    var destino = id ? $(id) : null;
    if (!id || id === "inicio") { ev.preventDefault(); window.scrollTo({ top: 0, behavior: reducir ? "auto" : "smooth" }); return; }
    if (!destino) return;
    ev.preventDefault();
    destino.scrollIntoView({ behavior: reducir ? "auto" : "smooth" });
  });

  var sel = $("sel");
  [].slice.call(document.querySelectorAll("[data-v]")).forEach(function (el) {
    el.addEventListener("click", function () {
      if (sel) sel.value = el.dataset.v;
      if (el.tagName === "BUTTON" && $("cotiza")) {
        $("cotiza").scrollIntoView({ behavior: reducir ? "auto" : "smooth" });
      }
    });
  });

  // Calculadora de costo del checador
  var rango = $("calc-n");
  if (rango) {
    var pesos = function (n) { return "$" + n.toLocaleString("es-MX"); };
    var calcular = function () {
      var n = parseInt(rango.value, 10) || 1;
      $("calc-num").textContent = n;
      $("calc-mes").textContent = pesos(n * PRECIO_USUARIO) + " MXN";
      $("calc-ano").textContent = "(" + pesos(n * PRECIO_USUARIO * 12) + " al año)";
      var campo = $("form-e");
      if (campo) campo.value = n;
    };
    rango.addEventListener("input", calcular);
    calcular();
  }

  var form = $("f");
  if (form) form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var d = new FormData(ev.target);
    // Cada campo que exista en el formulario se agrega al mensaje, en este orden.
    var campos = [["n", "Nombre"], ["t", "Teléfono"], ["c", "Correo"], ["e", "Empleados"],
                  ["g", "Tipo de negocio"], ["k", "Cajas"], ["s", "Interés"]];
    var m = "Hola, quiero mi cotización.";
    campos.forEach(function (c) {
      var v = String(d.get(c[0]) || "").trim();
      if (v) m += "\n" + c[1] + ": " + v;
    });
    $("wa").href = "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(m);
    $("mail").href = "mailto:" + CORREO + "?subject=" +
      encodeURIComponent("Cotización: " + d.get("s")) + "&body=" + encodeURIComponent(m);
    medir("lead_form", { solucion: d.get("s"), empleados: parseInt(d.get("e"), 10) || null, giro: d.get("g") || null, cajas: d.get("k") || null });
    ev.target.hidden = true;
    $("sent").hidden = false;
  });
})();

/* Menú de servicios plegable en celular */
(function () {
  var btn = document.querySelector(".mnav-btn");
  if (!btn) return;
  var nav = btn.closest("nav");
  function set(open) { nav.classList.toggle("open", open); btn.setAttribute("aria-expanded", open ? "true" : "false"); }
  btn.addEventListener("click", function (e) { e.stopPropagation(); set(!nav.classList.contains("open")); });
  document.addEventListener("click", function (e) { if (!nav.contains(e.target)) set(false); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") set(false); });
  nav.querySelectorAll(".cats a").forEach(function (a) { a.addEventListener("click", function () { set(false); }); });
})();
