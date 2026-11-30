/* =====================================================================
   fase1-alertas-reposicion.js  ·  Fase 1: Alertas y semaforo de reposicion
   Se carga DESPUES de js/core.js. No modifica funciones internas: las
   "envuelve" para anadir logica de alertas por encima.
   ===================================================================== */
(function () {
     "use strict";

   var KEY_PRODUCTOS = "inventarioLimpiezaDatos";

   function leerProductos() {
          try {
                   var raw = localStorage.getItem(KEY_PRODUCTOS);
                   var arr = raw ? JSON.parse(raw) : [];
                   return Array.isArray(arr) ? arr : [];
          } catch (e) {
                   return [];
          }
   }

   function norm(s) {
          return (s || "").toString().trim().toLowerCase();
   }

   // consumo = consumo mensual estimado. Convertimos a semanal (/4.33).
   function analizarProducto(p) {
          var stock = Number(p.stock) || 0;
          var consumoMensual = Number(p.consumo) || 0;
          var minimo = Number(p.minimo) || 0;
          var plazoMeses = Number(p.plazo) || 0;

       var consumoSemanal = consumoMensual > 0 ? consumoMensual / 4.33 : 0;
          var semanasCobertura = consumoSemanal > 0 ? stock / consumoSemanal : Infinity;
          var puntoPedido = minimo + consumoMensual * plazoMeses;

       var nivel;
          if (stock <= minimo || stock <= puntoPedido) {
                   nivel = "rojo";
          } else if (semanasCobertura <= 4 || stock <= puntoPedido * 1.25) {
                   nivel = "ambar";
          } else {
                   nivel = "verde";
          }

       return {
                nivel: nivel,
                semanasCobertura: semanasCobertura,
                puntoPedido: puntoPedido,
                necesitaReponer: nivel !== "verde"
       };
   }

   function textoCobertura(sem) {
          if (!isFinite(sem)) return "sin consumo definido";
          if (sem < 1) return "menos de 1 semana";
          return "~" + Math.round(sem) + " sem. de cobertura";
   }

   function inyectarEstilos() {
          if (document.getElementById("mejoras-estilos")) return;
          var css = ""
            + ".sem-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:var(--space-2xs,6px);vertical-align:middle}"
            + ".sem-rojo{background:var(--color-error)}.sem-ambar{background:var(--color-warning)}.sem-verde{background:var(--color-success)}"
            + ".sem-badge{display:inline-flex;align-items:center;gap:.35em;padding:2px var(--space-xs,8px);border-radius:var(--radius-pill);font:500 11px/1.4 var(--font-display);margin-left:var(--space-xs,8px);vertical-align:middle}"
            + ".sem-badge.sem-rojo{background:var(--color-error-wash);color:var(--color-error)}.sem-badge.sem-ambar{background:var(--color-warning-wash);color:var(--color-warning)}.sem-badge.sem-verde{background:var(--color-success-wash);color:var(--color-success)}"
            + ".hero-alerta-activa{color:var(--color-error) !important}"
            + ".prio-cobertura{font-size:12px;color:var(--color-muted);margin-top:4px}";
          var s = document.createElement("style");
          s.id = "mejoras-estilos";
          s.textContent = css;
          document.head.appendChild(s);
   }

   function actualizarKpiAlertas() {
          var productos = leerProductos();
          var enAlerta = productos.filter(function (p) {
                   return analizarProducto(p).necesitaReponer;
          });
          var el = document.getElementById("heroAlertas");
          if (el) {
                   el.textContent = String(enAlerta.length);
                   if (enAlerta.length > 0) el.classList.add("hero-alerta-activa");
                   else el.classList.remove("hero-alerta-activa");
          }
          return enAlerta;
   }

   function decorarPrioridad() {
          var lista = document.getElementById("priorityList");
          if (!lista) return;
          var productos = leerProductos();
          var porNombre = {};
          productos.forEach(function (p) { porNombre[norm(p.producto)] = p; });

       Array.prototype.forEach.call(lista.children, function (item) {
                if (item.querySelector(".sem-badge")) return;
                var titulo = item.querySelector("h2,h3,h4,h5,h6");
                if (!titulo) return;
                var p = porNombre[norm(titulo.textContent)];
                if (!p) return;
                var a = analizarProducto(p);

                                          var badge = document.createElement("span");
                badge.className = "sem-badge sem-" + a.nivel;
                badge.textContent = a.nivel === "rojo" ? "Reponer ya"
                           : a.nivel === "ambar" ? "Vigilar" : "OK";
                titulo.appendChild(badge);

                                          var cob = document.createElement("div");
                cob.className = "prio-cobertura";
                cob.innerHTML = '<span class="sem-dot sem-' + a.nivel + '"></span>' + textoCobertura(a.semanasCobertura);
                if (titulo.parentNode) titulo.parentNode.insertBefore(cob, titulo.nextSibling);
       });
   }

   function aplicarMejoras() {
          try {
                   inyectarEstilos();
                   actualizarKpiAlertas();
                   decorarPrioridad();
          } catch (e) {
                   console.warn("[app-mejoras] error:", e);
          }
   }

   function envolver(nombre) {
          var original = window[nombre];
          if (typeof original !== "function") return;
          window[nombre] = function () {
                   var r = original.apply(this, arguments);
                   requestAnimationFrame(aplicarMejoras);
                   return r;
          };
   }

   function init() {
          ["refrescarDashboard", "renderPriority", "renderTodoDesdeNube"].forEach(envolver);
          requestAnimationFrame(aplicarMejoras);
          setTimeout(aplicarMejoras, 800);
          setTimeout(aplicarMejoras, 2000);
   }

   if (document.readyState === "loading") {
          document.addEventListener("DOMContentLoaded", init);
   } else {
          init();
   }
})();
