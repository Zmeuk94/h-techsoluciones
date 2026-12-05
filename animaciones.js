/* Animaciones de H-Tech Soluciones: parallax, aparición al hacer scroll y barra de progreso.
   Lee la configuración de animaciones.json. Si no la encuentra, usa estos valores. */
(function () {
  var porDefecto = {
    parallax: { activo: true, intensidad: 1 },
    aparecer: { activo: true, umbral: 0.15 },
    barraProgreso: { activo: true },
    reloj: { activo: false }
  };

  var reducir = matchMedia("(prefers-reduced-motion: reduce)").matches;

  function iniciar(cfg) {
    var capas = [].slice.call(document.querySelectorAll("[data-s]"));
    var pendiente = false;

    function mover() {
      pendiente = false;
      var vh = innerHeight;
      capas.forEach(function (e) {
        var r = e.parentElement.getBoundingClientRect();
        if (r.bottom < -200 || r.top > vh + 200) return;
        var d = r.top + r.height / 2 - vh / 2;
        var y = d * parseFloat(e.dataset.s) * cfg.parallax.intensidad * -1;
        e.style.transform = "translate3d(0," + y.toFixed(1) + "px,0)";
      });
    }

    if (!reducir && cfg.parallax.activo) {
      addEventListener("scroll", function () {
        if (!pendiente) { pendiente = true; requestAnimationFrame(mover); }
      }, { passive: true });
      addEventListener("resize", mover);
      mover();
    }

    var items = [].slice.call(document.querySelectorAll(".rv"));
    if ("IntersectionObserver" in window && !reducir && cfg.aparecer.activo) {
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (x) {
          if (x.isIntersecting) { x.target.classList.add("in"); io.unobserve(x.target); }
        });
      }, { threshold: cfg.aparecer.umbral });
      items.forEach(function (e) { io.observe(e); });
    } else {
      items.forEach(function (e) { e.classList.add("in"); });
    }

    var barra = document.getElementById("bar");
    if (barra && !reducir && cfg.barraProgreso.activo) {
      var avance = function () {
        var h = document.documentElement.scrollHeight - innerHeight;
        barra.style.transform = "scaleX(" + (h > 0 ? Math.min(1, scrollY / h) : 0) + ")";
      };
      addEventListener("scroll", avance, { passive: true });
      avance();
    }

    var reloj = document.getElementById("clk");
    if (reloj && cfg.reloj && cfg.reloj.activo) {
      var hora = function () {
        var f = new Date();
        reloj.textContent = String(f.getHours()).padStart(2, "0") + ":" + String(f.getMinutes()).padStart(2, "0");
      };
      hora(); setInterval(hora, 10000);
    }
  }

  function mezclar(a, b) {
    var o = {};
    Object.keys(a).forEach(function (k) {
      o[k] = typeof a[k] === "object" ? mezclar(a[k], (b && b[k]) || {}) : (b && k in b ? b[k] : a[k]);
    });
    return o;
  }

  var origen = document.currentScript ? new URL("animaciones.json", document.currentScript.src).href : "animaciones.json";
  fetch(origen)
    .then(function (r) { return r.json(); })
    .then(function (j) { iniciar(mezclar(porDefecto, j)); })
    .catch(function () { iniciar(porDefecto); });
})();
