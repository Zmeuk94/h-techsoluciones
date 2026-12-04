/* Comportamiento del sitio de H-Tech Soluciones: botones de selección y formulario.
   Cambia 52XXXXXXXXXX por tu número de WhatsApp (con lada 52, sin + ni espacios). */
(function () {
  var WHATSAPP = "52XXXXXXXXXX";
  var CORREO = "contacto@htechsoluciones.com.mx";
  var reducir = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Mantiene la dirección limpia: h-techsoluciones.com, sin #inicio ni otros #
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  document.addEventListener("click", function (ev) {
    var a = ev.target.closest && ev.target.closest('a[href^="#"]');
    if (!a) return;
    var id = a.getAttribute("href").slice(1);
    var destino = id ? document.getElementById(id) : null;
    if (!id || id === "inicio") { ev.preventDefault(); window.scrollTo({ top: 0, behavior: reducir ? "auto" : "smooth" }); return; }
    if (!destino) return;
    ev.preventDefault();
    destino.scrollIntoView({ behavior: reducir ? "auto" : "smooth" });
  });

  [].slice.call(document.querySelectorAll("[data-v]")).forEach(function (el) {
    el.addEventListener("click", function () {
      document.getElementById("sel").value = el.dataset.v;
      if (el.tagName === "BUTTON") {
        document.getElementById("cotiza").scrollIntoView({ behavior: reducir ? "auto" : "smooth" });
      }
    });
  });

  document.getElementById("f").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var d = new FormData(ev.target);
    if (!(parseInt(d.get("e"), 10) > 0)) return;
    var m = "Hola, quiero mi cotización.\nNombre: " + d.get("n") + "\nCorreo: " + d.get("c") +
            "\nTeléfono: " + d.get("t") + "\nEmpleados: " + d.get("e") + "\nInterés: " + d.get("s");
    document.getElementById("wa").href = "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(m);
    document.getElementById("mail").href = "mailto:" + CORREO + "?subject=" +
      encodeURIComponent("Cotización: " + d.get("s")) + "&body=" + encodeURIComponent(m);
    ev.target.hidden = true;
    document.getElementById("sent").hidden = false;
  });
})();
