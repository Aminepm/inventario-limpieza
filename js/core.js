const meses = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];

const inventoryBody = document.getElementById("inventoryBody");
const priorityList = document.getElementById("priorityList");
const chartBox = document.getElementById("chartBox");
const productoSelector = document.getElementById("productoSelector");
const monthlyPricesGrid = document.getElementById("monthlyPricesGrid");
const productoResumen = document.getElementById("productoResumen");
const reporteBody = document.getElementById("reporteBody");

const STORAGE_KEY = "inventarioLimpiezaDatos";
const PEDIDOS_KEY = "inventarioLimpiezaPedidos";
const REPORTES_SEMANALES_KEY = "inventarioLimpiezaReportesSemanales";


// ─── Sincronizacion en la nube (Firebase) ──────────────────────────────────
const firebaseConfig = {
  apiKey: "AIzaSyAHmXLAc_3tjapG4E2F4CVwEnVKE8YEYXQ",
  authDomain: "control-inventario-2a868.firebaseapp.com",
  projectId: "control-inventario-2a868",
  storageBucket: "control-inventario-2a868.firebasestorage.app",
  messagingSenderId: "313505935802",
  appId: "1:313505935802:web:babcbdd45c2d03853d2d83"
};

let nubeDisponible = false;
let db = null;
let cloudDocRef = null;
let aplicandoCambioRemoto = false;

try {
  if (typeof firebase !== "undefined") {
    firebase.initializeApp(firebaseConfig);
    db = firebase.firestore();
    cloudDocRef = db.collection("inventario").doc("main");
    nubeDisponible = true;
  }
} catch (err) {
  console.error("No se pudo inicializar Firebase:", err);
  nubeDisponible = false;
}

// ── Indicador de estado de sincronización ───────────────────────────────────
// Muestra una pequeña etiqueta abajo a la derecha: "Guardando…",
// "Sincronizado" o "Sin conexión", para que sepas si tus cambios llegaron.
let _syncBadge = null;
function setEstadoSync(texto, color) {
  if (typeof document === "undefined" || !document.body) return;
  if (!_syncBadge) {
    _syncBadge = document.createElement("div");
    _syncBadge.id = "syncBadge";
    _syncBadge.style.cssText =
      "position:fixed;bottom:var(--space-sm);right:var(--space-sm);z-index:9999;padding:6px 12px;" +
      "border-radius:var(--radius-pill);font:500 12px/1 var(--font-display);color:var(--color-accent-ink);" +
      "box-shadow:var(--shadow-card);opacity:.92;" +
      "pointer-events:none;";
    document.body.appendChild(_syncBadge);
  }
  _syncBadge.textContent = texto;
  _syncBadge.style.background = color;
}
window.addEventListener("offline", function () { setEstadoSync("Sin conexión", "var(--color-error)"); });
window.addEventListener("online",  function () { setEstadoSync("Conexión restaurada", "var(--color-success)"); });

let _guardarNubeTimer = null;
function guardarDatosEnNube() {
  if (!nubeDisponible || aplicandoCambioRemoto) return;
  setEstadoSync("Guardando…", "var(--color-warning)");
  // Agrupa las ráfagas de tecleo: en lugar de escribir en la nube en cada
  // letra, espera ~600 ms tras el último cambio y guarda una sola vez.
  clearTimeout(_guardarNubeTimer);
  _guardarNubeTimer = setTimeout(async function () {
    try {
      await cloudDocRef.set({
        productos: productos,
        pedidos: pedidos,
        actualizado: new Date().toISOString()
      });
      setEstadoSync("Sincronizado", "var(--color-success)");
    } catch (err) {
      console.error("No se pudieron guardar los datos en la nube:", err);
      setEstadoSync("Sin conexión", "var(--color-error)");
    }
  }, 600);
}

function normalizarProductosNube(datos) {
  return datos.map(p => ({
    id: p.id || ("p" + Date.now() + Math.floor(Math.random() * 1000)),
    producto: p.producto || "",
    categoria: p.categoria || "",
    stock: Number(p.stock) || 0,
    minimo: Number(p.minimo) || 0,
    consumo: Number(p.consumo) || 0,
    costeBase: Number(p.costeBase) || 0,
    plazo: Number(p.plazo) || 1,
    consumoAnual2025: Number(p.consumoAnual2025) || 0,
    prioridadManual: ["alta", "normal", "baja"].includes(p.prioridadManual) ? p.prioridadManual : "normal",
    incluidoRecomendacion: p.incluidoRecomendacion !== false,
    preciosMensuales: Array.isArray(p.preciosMensuales) && p.preciosMensuales.length === 12
      ? p.preciosMensuales.map(v => Number(v) || 0)
      : new Array(12).fill(Number(p.costeBase) || 0)
  }));
}

function normalizarPedidosNube(datos) {
  return datos.map(p => ({
    id: p.id || ("pe" + Date.now() + Math.floor(Math.random() * 1000)),
    fecha: p.fecha || "",
    productoId: p.productoId || "",
    producto: p.producto || "",
    categoria: p.categoria || "",
    cantidad: Number(p.cantidad) || 0,
    precioUnitario: Number(p.precioUnitario) || 0,
    // Un pedido sin este campo es de antes de que existiera el envio
    // automatico a Sheets: ya estaba reflejado en el stock y en los reportes
    // de esa epoca, asi que se trata como YA confirmado (no como pendiente).
    // Solo se marca pendiente si se guardo explicitamente en false (p.ej.
    // porque el envio inmediato fallo por falta de conexion).
    entradaReportada: p.entradaReportada !== false
  }));
}

function renderTodoDesdeNube() {
  if (inventoryBody) inventoryBody.innerHTML = "";
  productos.forEach(prod => crearFilaProducto(prod));
  if (reporteBody) reporteBody.innerHTML = "";
  productos.forEach(prod => crearFilaReporte(prod)); // línea añadida
  refrescarSelectorProductos();
  refrescarSelectorPedidos();
  renderPedidos();
  refrescarDashboard();
  if (typeof renderPresupuestoEstimado === "function") renderPresupuestoEstimado();
  if (typeof renderRecomendacionPresupuesto === "function") renderRecomendacionPresupuesto();
}

async function cargarDatosDesdeNube() {
  if (!nubeDisponible) return;
  try {
    const snap = await cloudDocRef.get();
    if (snap.exists) {
      const datos = snap.data();
      aplicandoCambioRemoto = true;
      if (Array.isArray(datos.productos)) {
        productos = normalizarProductosNube(datos.productos);
        guardarProductos();
      }
      if (Array.isArray(datos.pedidos)) {
        pedidos = normalizarPedidosNube(datos.pedidos);
        guardarPedidos();
      }
      renderTodoDesdeNube();
            aplicandoCambioRemoto = false;
      if (typeof sincronizarStockDesdeSheets === "function") sincronizarStockDesdeSheets();
    } else {
      await guardarDatosEnNube();
    }
  } catch (err) {
    console.error("No se pudieron cargar los datos desde la nube:", err);
  }
}

let sincronizacionIniciada = false;

function iniciarSincronizacionNube() {
    if (!nubeDisponible || sincronizacionIniciada) return;
    sincronizacionIniciada = true;
  cloudDocRef.onSnapshot(function(snap) {
    if (!snap.exists) return;

    // 1) Eco inmediato de nuestra propia escritura (aún no confirmada por el
    //    servidor). No re-dibujamos: si lo hiciéramos, se destruiría el campo
    //    donde estás escribiendo y perderías el foco en cada letra.
    if (snap.metadata.hasPendingWrites) return;

    const datos = snap.data();

    // 2) Confirmación del servidor de un cambio que ya teníamos localmente.
    //    Si el contenido entrante es idéntico a lo que ya tenemos en memoria,
    //    es nuestro propio cambio: tampoco re-dibujamos. Solo re-dibujamos
    //    cuando el cambio viene de OTRO dispositivo (datos distintos).
    const entrante = JSON.stringify({
      productos: Array.isArray(datos.productos) ? normalizarProductosNube(datos.productos) : [],
      pedidos: Array.isArray(datos.pedidos) ? normalizarPedidosNube(datos.pedidos) : []
    });
    const actual = JSON.stringify({ productos: productos, pedidos: pedidos });
    if (entrante === actual) return;

    aplicandoCambioRemoto = true;
    if (Array.isArray(datos.productos)) {
      productos = normalizarProductosNube(datos.productos);
      guardarProductos();
    }
    if (Array.isArray(datos.pedidos)) {
      pedidos = normalizarPedidosNube(datos.pedidos);
      guardarPedidos();
    }
    renderTodoDesdeNube();
        aplicandoCambioRemoto = false;
  }, function(err) {
    console.error("Error en la sincronizacion en tiempo real:", err);
  });
}
function cargarProductosGuardados() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return [];
        const datos = JSON.parse(raw);
        if (!Array.isArray(datos)) return [];
        return datos.map(p => ({
            id: p.id || ("p" + Date.now() + Math.floor(Math.random() * 1000)),
            producto: p.producto || "",
            categoria: p.categoria || "",
            stock: Number(p.stock) || 0,
            minimo: Number(p.minimo) || 0,
            consumo: Number(p.consumo) || 0,
            costeBase: Number(p.costeBase) || 0,
            plazo: Number(p.plazo) || 1,
    consumoAnual2025: Number(p.consumoAnual2025) || 0,
    prioridadManual: ["alta", "normal", "baja"].includes(p.prioridadManual) ? p.prioridadManual : "normal",
    incluidoRecomendacion: p.incluidoRecomendacion !== false,
            preciosMensuales: Array.isArray(p.preciosMensuales) && p.preciosMensuales.length === 12
            ? p.preciosMensuales.map(v => Number(v) || 0)
                : new Array(12).fill(Number(p.costeBase) || 0)
        }));
    } catch (err) {
        console.error("No se pudieron cargar los datos guardados:", err);
        return [];
    }
}

function guardarProductos() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(productos));
    } catch (err) {
        console.error("No se pudieron guardar los datos:", err);
    }

  if (!aplicandoCambioRemoto) { guardarDatosEnNube(); }
}

function cargarPedidosGuardados() {
  try {
    const raw = localStorage.getItem(PEDIDOS_KEY);
    if (!raw) return [];
    const datos = JSON.parse(raw);
    if (!Array.isArray(datos)) return [];
    return datos.map(p => ({
      id: p.id || ("pe" + Date.now() + Math.floor(Math.random() * 1000)),
      fecha: p.fecha || "",
      productoId: p.productoId || "",
      producto: p.producto || "",
      categoria: p.categoria || "",
      cantidad: Number(p.cantidad) || 0,
      precioUnitario: Number(p.precioUnitario) || 0,
      // Un pedido sin este campo es de antes de que existiera el envio
      // automatico a Sheets: ya estaba reflejado en el stock y en los reportes
      // de esa epoca, asi que se trata como YA confirmado (no como pendiente).
      // Solo se marca pendiente si se guardo explicitamente en false (p.ej.
      // porque el envio inmediato fallo por falta de conexion).
      entradaReportada: p.entradaReportada !== false
    }));
  } catch (err) {
    console.error("No se pudieron cargar los pedidos guardados:", err);
    return [];
  }
}

function guardarPedidos() {
  try {
    localStorage.setItem(PEDIDOS_KEY, JSON.stringify(pedidos));
  } catch (err) {
    console.error("No se pudieron guardar los pedidos:", err);
  }

  if (!aplicandoCambioRemoto) { guardarDatosEnNube(); }
}

let productos = cargarProductosGuardados();
let pedidos = cargarPedidosGuardados();
let currentYear = new Date().getFullYear();
const yearMin = 2025;
const yearMax = currentYear + 5;
let currentMonthIndex = 12;

// ─── Helpers ──────────────────────────────────────────────────

function statusData(stock, minimo, consumo) {
    const cobertura = consumo > 0 ? stock / consumo : 0;
    if (stock <= minimo) return { text: "Crítico", cls: "status-risk", level: 3, cobertura };
    if (cobertura < 1.5) return { text: "Bajo", cls: "status-low", level: 2, cobertura };
    return { text: "Correcto", cls: "status-ok", level: 1, cobertura };
}

// Misma logica que previsionTexto() en pantalla.html: con el stock y el
// consumo mensual actuales, hasta que fecha aproximada llega el stock.
function previsionCobertura(stock, consumo) {
    if (stock <= 0) return "Sin stock";
    if (consumo <= 0) return "Sin datos de consumo";
    const dias = Math.round((stock / consumo) * 30.44);
    if (dias < 1) return "Se agota hoy";
    const fecha = new Date();
    fecha.setDate(fecha.getDate() + dias);
    return "Cubierto hasta el " + fecha.toLocaleDateString("es-ES", { day: "numeric", month: "long" });
}

function forecastAnnualUnits(consumo) {
    return Math.ceil(consumo * 12);
}

function gastoAnualProducto(prod) {
    return meses.reduce((total, _, i) => {
        return total + prod.consumo * (prod.preciosMensuales[i] || prod.costeBase || 0);
    }, 0);
}

function formatCurrency(value) {
    return new Intl.NumberFormat("es-ES", {
        style: "currency", currency: "EUR", maximumFractionDigits: 2
    }).format(value || 0);
}

function formatNumber(value) {
    return new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0 }).format(value || 0);
}

// Neutraliza caracteres especiales (", <, >, &, ') antes de meter texto del
// usuario dentro de HTML, para que un nombre con comillas o símbolos no rompa
// la tabla ni permita inyectar etiquetas.
function escaparHTML(v) {
    return String(v == null ? "" : v)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

// ── Notificaciones en pantalla (sustituyen a los "alert" del navegador) ──────
// Muestra un aviso en la esquina superior derecha que desaparece solo.
//   tipo: "error" (rojo), "ok" (verde) o "info" (gris, por defecto).
function mostrarNotificacion(mensaje, tipo) {
    let cont = document.getElementById("notificaciones");
    if (!cont) {
        cont = document.createElement("div");
        cont.id = "notificaciones";
        cont.style.cssText =
            "position:fixed;top:var(--space-md);right:var(--space-md);z-index:10000;display:flex;" +
            "flex-direction:column;gap:var(--space-xs);max-width:340px;";
        document.body.appendChild(cont);
    }
    const colores = { error: "var(--color-error)", ok: "var(--color-success)", info: "var(--color-graphite)" };
    const aviso = document.createElement("div");
    aviso.textContent = mensaje;
    aviso.style.cssText =
        "background:" + (colores[tipo] || colores.info) + ";color:var(--color-accent-ink);" +
        "padding:var(--space-sm) var(--space-md);border-radius:var(--radius-card);font:600 .9rem var(--font-body);" +
        "box-shadow:var(--shadow-key);opacity:0;transform:translateX(20px);" +
        "transition:opacity .25s ease, transform .25s ease;";
    cont.appendChild(aviso);
    requestAnimationFrame(function () {
        aviso.style.opacity = "1";
        aviso.style.transform = "translateX(0)";
    });
    setTimeout(function () {
        aviso.style.opacity = "0";
        aviso.style.transform = "translateX(20px)";
        setTimeout(function () { aviso.remove(); }, 300);
    }, 3500);
}

// ─── Inventario ─────────────────────────────────────────────────────────────

function crearFilaProducto(prod) {
    const tr = document.createElement("tr");
    tr.dataset.id = prod.id;
    tr.innerHTML = `
    <td><input data-field="producto" value="${escaparHTML(prod.producto)}"></td>
    <td><input data-field="categoria" value="${escaparHTML(prod.categoria)}"></td>
    <td><input data-field="stock" type="number" min="0" step="1" value="${prod.stock}"></td>
    <td><input data-field="minimo" type="number" min="0" step="1" value="${prod.minimo}"></td>
    <td><input data-field="consumo" type="number" min="0" step="0.01" value="${prod.consumo}"></td>
    <td><input data-field="costeBase" type="number" min="0" step="0.01" value="${prod.costeBase}"></td>
    <td><input data-field="plazo" type="number" min="0" step="0.5" value="${prod.plazo}"></td>
    <td class="status-cell"></td>
    <td class="cobertura-cell"></td>
    <td class="forecast-units"></td>
    <td class="forecast-cost"></td>
    <td class="acciones-cell">
    <button class="btn btn-secondary btn-precios" type="button">Editar precios</button>
    <button class="btn btn-danger btn-eliminar" type="button">Eliminar</button>
    </td>
    `;
    inventoryBody.appendChild(tr);

tr.querySelectorAll("input").forEach(input => {
    input.addEventListener("input", () => actualizarProductoDesdeFila(tr));
});

tr.querySelector(".btn-precios").addEventListener("click", () => {
    seleccionarProducto(prod.id);
    document.getElementById("precios").scrollIntoView({ behavior: "smooth" });
});

tr.querySelector(".btn-eliminar").addEventListener("click", () => {
    eliminarProducto(prod.id);
});
}

function eliminarProducto(id) {
    const prod = productos.find(p => p.id === id);
    const nombre = prod && prod.producto ? prod.producto : "este producto";
    const confirmado = window.confirm(`¿Seguro que quieres eliminar "${nombre}"? Esta acción no se puede deshacer.`);
    if (!confirmado) return;

productos = productos.filter(p => p.id !== id);
    const tr = inventoryBody.querySelector(`tr[data-id="${id}"]`);
    if (tr) tr.remove();
    refrescarDashboard();
}

function actualizarProductoDesdeFila(tr) {
    const id = tr.dataset.id;
    const prod = productos.find(p => p.id === id);
    if (!prod) return;
    tr.querySelectorAll("input").forEach(input => {
        const key = input.dataset.field;
        const value = ["producto","categoria"].includes(key) ? input.value : (Number(input.value) || 0);
        prod[key] = value;
    });
    refrescarDashboard();
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

function refrescarDashboard() {
    guardarProductos();
    let totalGastoAnual = 0;
    let alertCount = 0;
    const gastosMensuales = new Array(12).fill(0);
    let proximaReposicion = null;

productos.forEach(prod => {
    const status = statusData(prod.stock, prod.minimo, prod.consumo);
    const annualUnits = forecastAnnualUnits(prod.consumo);
    const annualCost = gastoAnualProducto(prod);
    totalGastoAnual += annualCost;
    if (status.level >= 2) alertCount++;

    if (prod.consumo > 0) {
        const diasCobertura = (Number(prod.stock) || 0) / prod.consumo * 30.44;
        if (!proximaReposicion || diasCobertura < proximaReposicion.dias) {
            proximaReposicion = {
                dias: diasCobertura,
                nombre: prod.producto || "Producto sin nombre",
                texto: previsionCobertura(prod.stock, prod.consumo),
                cls: status.cls
            };
        }
    }

                  meses.forEach((_, i) => {
                      gastosMensuales[i] += prod.consumo * (prod.preciosMensuales[i] || prod.costeBase || 0);
                  });

                  const tr = inventoryBody.querySelector(`tr[data-id="${prod.id}"]`);
    if (tr) {
        tr.querySelector(".status-cell").innerHTML = `<span class="status-chip ${status.cls}">${status.text}</span>`;
        const coberturaCell = tr.querySelector(".cobertura-cell");
        coberturaCell.textContent = previsionCobertura(prod.stock, prod.consumo);
        coberturaCell.className = "cobertura-cell " + status.cls;
        tr.querySelector(".forecast-units").textContent = formatNumber(annualUnits);
        tr.querySelector(".forecast-cost").textContent = formatCurrency(annualCost);
        // El stock puede cambiar por vias que no pasan por este input (pedidos,
        // sincronizacion con Google Sheets...); lo refrescamos aqui tambien,
        // salvo que el usuario este escribiendo en el mismo campo ahora mismo.
        const stockInput = tr.querySelector('input[data-field="stock"]');
        if (stockInput && document.activeElement !== stockInput) {
            stockInput.value = prod.stock;
        }
    }
});

document.getElementById("heroProductos").textContent = formatNumber(productos.length);
    document.getElementById("heroCoste").textContent = formatCurrency(totalGastoAnual);
    document.getElementById("heroAlertas").textContent = formatNumber(alertCount);

const heroProximaReposicion = document.getElementById("heroProximaReposicion");
    if (heroProximaReposicion) {
        heroProximaReposicion.textContent = proximaReposicion
            ? proximaReposicion.nombre + ": " + proximaReposicion.texto
            : "Sin datos de consumo";
        heroProximaReposicion.className = "mini-stat-text" + (proximaReposicion ? " " + proximaReposicion.cls : "");
    }

const maxMes = gastosMensuales.reduce((maxIdx, val, idx, arr) => val > arr[maxIdx] ? idx : maxIdx, 0);
    document.getElementById("heroMesMax").textContent =
        gastosMensuales[maxMes] > 0 ? `${meses[maxMes]}: ${formatCurrency(gastosMensuales[maxMes])}` : "Sin datos";

renderPriority();
    renderChart(gastosMensuales);
  renderChartReal(gastosRealesPorMes(currentYear));
  renderPieChart();
    refrescarSelectorProductos();
  refrescarSelectorPedidos();
    if (typeof refrescarSelectorReporte === "function") refrescarSelectorReporte();
    actualizarNotaPeriodo();
    actualizarStockEnTablaReporte();
}

// ─── Prioridad ───────────────────────────────────────────────────────────────

function renderPriority() {
    priorityList.innerHTML = "";
    if (!productos.length) {
        priorityList.innerHTML = `<div class="note-item"><p>Añade productos para ver prioridades de compra.</p></div>`;
        return;
    }
    const sorted = [...productos].sort((a, b) => {
        const sa = statusData(a.stock, a.minimo, a.consumo);
        const sb = statusData(b.stock, b.minimo, b.consumo);
        const ca = gastoAnualProducto(a);
        const cb = gastoAnualProducto(b);
        return (sb.level - sa.level) || (cb - ca);
    }).slice(0, 5);

sorted.forEach(prod => {
    const status = statusData(prod.stock, prod.minimo, prod.consumo);
    const reorderPoint = Math.ceil(prod.consumo * Math.max(prod.plazo, 1));
    const div = document.createElement("div");
    div.className = "note-item";
    div.innerHTML = `
    <h5>${escaparHTML(prod.producto) || "Producto sin nombre"}</h5>
    <p>Estado: <strong>${status.text}</strong>, gasto anual: <strong>${formatCurrency(gastoAnualProducto(prod))}</strong><br>
    Punto de pedido sugerido: <strong>${formatNumber(reorderPoint)}</strong></p>
    `;
    priorityList.appendChild(div);
});
}

// ─── Gráfico ─────────────────────────────────────────────────────────────────

function renderChart(gastosMensuales) {
  chartBox.innerHTML = "";
  if (!gastosMensuales.some(v => v > 0)) {
    chartBox.innerHTML = `<p class="footer-note">No hay datos de gasto para mostrar.</p>`;
    return;
  }
  // Agrupar los 12 meses en 4 trimestres (suma de cada 3 meses)
  const trimestres = [0, 1, 2, 3].map(q =>
    gastosMensuales.slice(q * 3, q * 3 + 3).reduce((a, b) => a + b, 0)
  );
  const etiquetasTrim = ["1T", "2T", "3T", "4T"];
  const max = Math.max(...trimestres, 1);
  trimestres.forEach((valor, i) => {
    const col = document.createElement("div");
    col.className = "bar-col";
    const altura = Math.max((valor / max) * 100, 5);
    col.innerHTML = `
      <div class="bar-track"><div class="bar-fill" style="height:${altura}%"></div></div>
      <div class="bar-value">${formatCurrency(valor)}</div>
      <div class="bar-label">${etiquetasTrim[i]}</div>`;
    chartBox.appendChild(col);
  });
}

function gastosRealesPorMes(year) {
  const arr = new Array(12).fill(0);
  pedidos.forEach(p => {
    if (!p.fecha) return;
    const d = new Date(p.fecha);
    if (isNaN(d.getTime()) || d.getFullYear() !== year) return;
    arr[d.getMonth()] += p.cantidad * p.precioUnitario;
  });
  return arr;
}

function renderChartReal(gastosReales) {
  const box = document.getElementById("chartBoxReal");
  if (!box) return;
  box.innerHTML = "";
  if (!gastosReales.some(v => v > 0)) {
    box.innerHTML = "<p class=\"footer-note\">Todavia no has anadido pedidos reales para el ano seleccionado.</p>";
    return;
  }
  const max = Math.max(...gastosReales, 1);
  gastosReales.forEach((valor, i) => {
    const col = document.createElement("div");
    col.className = "bar-col";
    const altura = Math.max((valor / max) * 100, 5);
    col.innerHTML = "<div class=\"bar-track\"><div class=\"bar-fill\" style=\"height:" + altura + "%\"></div></div>" +
      "<div class=\"bar-value\">" + formatCurrency(valor) + "</div>" +
      "<div class=\"bar-label\">" + meses[i].slice(0,3) + "</div>";
    box.appendChild(col);
  });
}

// Paleta categorica para el grafico de tarta: canvas no puede leer custom
// properties, asi que aqui se repiten en oklch() los mismos tonos del tema.
const PIE_COLORS = ["oklch(52% 0.19 258)","oklch(62% 0.15 70)","oklch(55% 0.11 190)","oklch(50% 0.16 320)",
  "oklch(50% 0.12 150)","oklch(58% 0.1 240)","oklch(55% 0.13 40)","oklch(46% 0.17 285)",
  "oklch(48% 0.09 140)","oklch(40% 0.03 258)"];

function renderPieChart() {
  const canvas = document.getElementById("pieChart");
  const legend = document.getElementById("pieLegend");
  if (!canvas || !legend) return;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  legend.innerHTML = "";

  const usarReales = pedidos.length > 0;
  const totals = {};
  if (usarReales) {
    pedidos.forEach(p => {
      const key = p.producto || "Sin nombre";
      totals[key] = (totals[key] || 0) + p.cantidad * p.precioUnitario;
    });
  } else {
    productos.forEach(prod => {
      const key = prod.producto || "Sin nombre";
      totals[key] = (totals[key] || 0) + gastoAnualProducto(prod);
    });
  }

  const entries = Object.entries(totals).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, e) => s + e[1], 0);

  if (!entries.length || total <= 0) {
    ctx.font = "14px 'IBM Plex Sans', sans-serif";
    ctx.fillStyle = "oklch(50% 0.018 258)";
    ctx.fillText("Sin datos suficientes", 20, canvas.height / 2);
    return;
  }

  const cx = canvas.width / 2, cy = canvas.height / 2, radius = Math.min(cx, cy) - 6;
  let start = -Math.PI / 2;
  entries.forEach((entry, i) => {
    const label = entry[0];
    const value = entry[1];
    const slice = (value / total) * Math.PI * 2;
    const color = PIE_COLORS[i % PIE_COLORS.length];
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, start, start + slice);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    start += slice;

    const item = document.createElement("div");
    item.style.cssText = "display:flex;align-items:center;gap:var(--space-xs);font-size:var(--text-sm);";
    const pct = ((value / total) * 100).toFixed(1);
    item.innerHTML = "<span style=\"width:11px;height:11px;border-radius:3px;background:" + color + ";display:inline-block;flex-shrink:0;\"></span>" +
      escaparHTML(label) + ": <strong class=\"num\">" + formatCurrency(value) + "</strong> <span class=\"num footer-note\">(" + pct + "%)</span>";
    legend.appendChild(item);
  });
}


// ─── Selector de producto ────────────────────────────────────────────────────

// Cuando es true, indica que estás editando un precio en ese momento, para no
// reconstruir la rejilla de precios (lo que destruiría el campo y el foco).
let editandoPrecios = false;

function refrescarSelectorProductos() {
    const selectedId = productoSelector.value;
    productoSelector.innerHTML = "";
    const optDefault = document.createElement("option");
    optDefault.value = "";
    optDefault.textContent = "Selecciona un producto";
    productoSelector.appendChild(optDefault);

productos.forEach(prod => {
    const opt = document.createElement("option");
    opt.value = prod.id;
    opt.textContent = prod.producto || `Producto ${prod.id}`;
    productoSelector.appendChild(opt);
});

if (productos.some(p => p.id === selectedId)) {
    productoSelector.value = selectedId;
    // Si estás editando un precio, NO reconstruimos la rejilla (perderías el
    // foco). Solo la reconstruimos cuando el cambio viene de otro sitio.
    if (!editandoPrecios) seleccionarProducto(selectedId);
}
}

function seleccionarProducto(id) {
    const prod = productos.find(p => p.id === id);
    if (!prod) {
        monthlyPricesGrid.innerHTML = "";
        productoResumen.textContent = "Selecciona un producto para editar sus precios.";
        return;
    }
    if (!Array.isArray(prod.preciosMensuales) || prod.preciosMensuales.length !== 12) {
        prod.preciosMensuales = new Array(12).fill(prod.costeBase || 0);
    }
    monthlyPricesGrid.innerHTML = "";
    meses.forEach((mes, i) => {
        const wrapper = document.createElement("div");
        wrapper.className = "field";
        wrapper.innerHTML = `
        <label>${mes}</label>
        <input type="number" min="0" step="0.01" value="${prod.preciosMensuales[i]}" data-mes="${i}">
        `;
        monthlyPricesGrid.appendChild(wrapper);
    });

monthlyPricesGrid.querySelectorAll("input").forEach(input => {
    input.addEventListener("input", () => {
        const idx = Number(input.dataset.mes);
        prod.preciosMensuales[idx] = Number(input.value) || 0;
        editandoPrecios = true;
        refrescarDashboard();
        editandoPrecios = false;
        actualizarResumenProducto(prod);
    });
});
    actualizarResumenProducto(prod);
}

function actualizarResumenProducto(prod) {
    const gastosMensuales = meses.map((_, i) => prod.consumo * (prod.preciosMensuales[i] || prod.costeBase || 0));
    const total = gastosMensuales.reduce((s, v) => s + v, 0);
    const media = total / 12;
    const idxMax = gastosMensuales.reduce((maxIdx, val, idx, arr) => val > arr[maxIdx] ? idx : maxIdx, 0);
    const idxMin = gastosMensuales.reduce((minIdx, val, idx, arr) => val < arr[minIdx] ? idx : minIdx, 0);
    productoResumen.innerHTML = `
    Gasto anual previsto: <strong>${formatCurrency(total)}</strong><br>
    Gasto medio mensual: <strong>${formatCurrency(media)}</strong><br>
    Mes de mayor gasto: <strong>${meses[idxMax]}: ${formatCurrency(gastosMensuales[idxMax])}</strong><br>
    Mes de menor gasto: <strong>${meses[idxMin]}: ${formatCurrency(gastosMensuales[idxMin])}</strong>
    `;
}

productoSelector.addEventListener("change", () => {
    seleccionarProducto(productoSelector.value);
});

// ─── Periodo ─────────────────────────────────────────────────────────────────

function initPeriodo() {
    const yearSelect = document.getElementById("yearSelect");
    const monthSelect = document.getElementById("monthSelect");
    if (!yearSelect || !monthSelect) return;

yearSelect.innerHTML = "";
    for (let y = yearMin; y <= yearMax; y++) {
        const opt = document.createElement("option");
        opt.value = String(y);
        opt.textContent = String(y);
        yearSelect.appendChild(opt);
    }
    yearSelect.value = String(currentYear);

monthSelect.innerHTML = "";
    meses.forEach((mes, idx) => {
        const opt = document.createElement("option");
        opt.value = String(idx);
        opt.textContent = mes;
        monthSelect.appendChild(opt);
    });
    const optAll = document.createElement("option");
    optAll.value = "12";
    optAll.textContent = "Todo el año";
    monthSelect.appendChild(optAll);
    monthSelect.value = "12";

yearSelect.addEventListener("change", () => {
    currentYear = Number(yearSelect.value);
    refrescarDashboard();
});
    monthSelect.addEventListener("change", () => {
        currentMonthIndex = Number(monthSelect.value);
        refrescarDashboard();
    });
}

function actualizarNotaPeriodo() {
    const note = document.getElementById("periodNote");
    if (!note) return;
    const mesRef = currentMonthIndex === 12 ? "Todo el año" : meses[currentMonthIndex];
    note.textContent = `Año seleccionado: ${currentYear}. Mes de referencia: ${mesRef}.`;
}

// ─── Tema ────────────────────────────────────────────────────────────────────

function initTheme() {
    const btn = document.querySelector("[data-theme-toggle]");
    const root = document.documentElement;
    if (!btn) return;
    let theme = localStorage.getItem("theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

const render = () => {
    root.setAttribute("data-theme", theme);
    btn.innerHTML = theme === "dark"
    ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
    <circle cx="12" cy="12" r="5"></circle>
    <line x1="12" y1="1" x2="12" y2="3"></line>
    <line x1="12" y1="21" x2="12" y2="23"></line>
    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
    <line x1="1" y1="12" x2="3" y2="12"></line>
    <line x1="21" y1="12" x2="23" y2="12"></line>
    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
    </svg>`
        : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
        </svg>`;
};

btn.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    localStorage.setItem("theme", theme);
    render();
});

render();
}

// ─── Añadir producto ──────────────────────────────────────────────────────────

function crearProductoVacio() {
    return {
        id: "p" + Date.now() + Math.floor(Math.random() * 1000),
        producto: "",
        categoria: "",
        stock: 0,
        minimo: 0,
        consumo: 0,
        costeBase: 0,
        plazo: 1,
        preciosMensuales: new Array(12).fill(0)
    };
}

function initAddRow() {
    const btn = document.getElementById("addRow");
    if (!btn) return;
    btn.addEventListener("click", () => {
        const prod = crearProductoVacio();
        productos.push(prod);
        crearFilaProducto(prod);
      crearFilaReporte(prod);
        refrescarDashboard();
    });
}

// ─── Pedidos / compras reales ────────────────────────────────────────────────

function refrescarSelectorPedidos() {
  const select = document.getElementById("pedido-producto");
  if (!select) return;
  const selectedId = select.value;
  select.innerHTML = "";
  const optDefault = document.createElement("option");
  optDefault.value = "";
  optDefault.textContent = "Selecciona un producto...";
  select.appendChild(optDefault);
  productos.forEach(prod => {
    const opt = document.createElement("option");
    opt.value = prod.id;
    opt.textContent = prod.producto || ("Producto " + prod.id);
    select.appendChild(opt);
  });
  if (productos.some(p => p.id === selectedId)) select.value = selectedId;
}

function initPedidos() {
  const select = document.getElementById("pedido-producto");
  const btn = document.getElementById("addPedido");
  const fechaInput = document.getElementById("pedido-fecha");
  if (!select || !btn) return;

  if (fechaInput && !fechaInput.value) {
    fechaInput.value = new Date().toISOString().split("T")[0];
  }

  select.addEventListener("change", () => {
    const prod = productos.find(p => p.id === select.value);
    const precioInput = document.getElementById("pedido-precio");
    if (prod && precioInput && !precioInput.value) {
      precioInput.value = prod.costeBase || "";
    }
  });

  btn.addEventListener("click", () => {
    const prodId = select.value;
    const prod = productos.find(p => p.id === prodId);
    if (!prod) { mostrarNotificacion("Selecciona un producto.", "error"); return; }
    const cantidad = Number(document.getElementById("pedido-cantidad").value) || 0;
    const precio = Number(document.getElementById("pedido-precio").value) || 0;
    const fecha = fechaInput ? fechaInput.value : "";
    if (cantidad <= 0) { mostrarNotificacion("Indica una cantidad mayor que 0.", "error"); return; }
    if (!fecha) { mostrarNotificacion("Indica la fecha del pedido.", "error"); return; }

    const stockAntes = Number(prod.stock) || 0;
    const nuevoPedido = {
      id: "pe" + Date.now() + Math.floor(Math.random() * 1000),
      fecha,
      productoId: prod.id,
      producto: prod.producto || "Producto sin nombre",
      categoria: prod.categoria || "",
      cantidad,
      precioUnitario: precio,
      entradaReportada: false
    };
    pedidos.push(nuevoPedido);

    prod.stock = stockAntes + cantidad;
    const tr = inventoryBody.querySelector("tr[data-id=\"" + prod.id + "\"]");
    if (tr) {
      const stockInput = tr.querySelector("input[data-field=\"stock\"]");
      if (stockInput) stockInput.value = prod.stock;
    }
    actualizarStockEnTablaReporte();

    guardarPedidos();
    document.getElementById("pedido-cantidad").value = "";
    document.getElementById("pedido-precio").value = "";
    renderPedidos();
    refrescarDashboard();
    // No esperamos a que llegue el proximo reporte semanal de consumo: el
    // pedido ya es una entrada real, asi que se envia a Sheets nada mas
    // registrarlo. Si falla (sin conexion), queda pendiente y se recupera
    // igualmente en el siguiente envio del reporte semanal (ver
    // enviarReporteSemanal).
    enviarEntradaPedidoASheets(nuevoPedido, prod, stockAntes);
  });
}

function eliminarPedido(id) {
  const pedido = pedidos.find(p => p.id === id);
  if (pedido) {
    const prod = productos.find(p => p.id === pedido.productoId);
    if (prod) {
      prod.stock = Math.max(0, (Number(prod.stock) || 0) - pedido.cantidad);
      const tr = inventoryBody.querySelector("tr[data-id=\"" + prod.id + "\"]");
      if (tr) {
        const stockInput = tr.querySelector("input[data-field=\"stock\"]");
        if (stockInput) stockInput.value = prod.stock;
      }
      guardarProductos();
    }
  }
  pedidos = pedidos.filter(p => p.id !== id);
  guardarPedidos();
  renderPedidos();
  refrescarDashboard();
}

function renderPedidos() {
  const tbody = document.getElementById("pedidosBody");
  const resumen = document.getElementById("pedidosResumen");
  if (!tbody) return;
  tbody.innerHTML = "";
  const ordenados = [...pedidos].sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""));
  ordenados.forEach(p => {
    const tr = document.createElement("tr");
    const total = p.cantidad * p.precioUnitario;
    tr.innerHTML = "<td>" + (p.fecha || "-") + "</td>" +
      "<td>" + escaparHTML(p.producto) + "</td>" +
      "<td>" + formatNumber(p.cantidad) + "</td>" +
      "<td>" + formatCurrency(p.precioUnitario) + "</td>" +
      "<td>" + formatCurrency(total) + "</td>" +
      "<td><button class=\"btn btn-danger btn-eliminar-pedido\" data-id=\"" + p.id + "\" type=\"button\">Eliminar</button></td>";
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll(".btn-eliminar-pedido").forEach(btn => {
    btn.addEventListener("click", () => eliminarPedido(btn.dataset.id));
  });
  if (resumen) {
    const totalGeneral = pedidos.reduce((s, p) => s + p.cantidad * p.precioUnitario, 0);
    resumen.innerHTML = "Pedidos registrados: <strong>" + formatNumber(pedidos.length) + "</strong><br>" +
      "Gasto real acumulado: <strong>" + formatCurrency(totalGeneral) + "</strong>";
  }
}


// ─── Exportar CSV ─────────────────────────────────────────────────────────────

function exportarCSV() {
    const headers = ["Producto","Categoria","Stock actual","Stock minimo","Consumo mensual","Coste base","Plazo entrega","Gasto anual"];
    const filas = productos.map(prod => [
        prod.producto,
        prod.categoria,
        prod.stock,
        prod.minimo,
        prod.consumo,
        prod.costeBase,
        prod.plazo,
        gastoAnualProducto(prod).toFixed(2)
        ]);
    const csv = [headers, ...filas].map(fila => fila.map(campo => `"${String(campo).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "inventario-limpieza.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}
async function exportarDashboardExcel() {
  // === DATOS (ajusta los nombres a tus variables reales) ===
  // pedidos: array de líneas con {producto, categoria, cantidad, precioUnitario, total, fecha}
  // inventario: array con {producto, categoria, stock, minimo, consumo, coste}
  const inv = inventario;             // <-- tu array real de inventario
  const lineas = pedidos;            // <-- tu array real de pedidos

  const eur = '#,##0.00" €"';
  const totalGasto = lineas.reduce((a, b) => a + (b.total || 0), 0);
  const valorInv = inv.reduce((a, b) => a + (b.stock * b.coste), 0);
  const bajoMin = inv.filter(x => x.stock < x.minimo).length;

  // Gasto por mes (índice 0=Enero ... 11=Diciembre)
  const meses = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
  const gastoMes = new Array(12).fill(0);
  lineas.forEach(l => {
    const m = parseInt((l.fecha || '').slice(5, 7), 10) - 1;
    if (m >= 0 && m < 12) gastoMes[m] += (l.total || 0);
  });

  const wb = new ExcelJS.Workbook();

  // ---------- HOJA 1: DASHBOARD ----------
  const d = wb.addWorksheet('Dashboard');
  d.mergeCells('A1:F1');
  d.getCell('A1').value = 'CONTROL DE STOCK & GASTO · MATERIAL LIMPIEZA';
  d.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  d.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF01696F' } };
  d.getRow(1).height = 24;

  // KPIs
  const kpis = [
    ['GASTO TOTAL', totalGasto, eur],
    ['VALOR INVENTARIO', valorInv, eur],
    ['PRODUCTOS', inv.length, '0'],
    ['BAJO MÍNIMO', bajoMin, '0'],
  ];
  kpis.forEach((k, i) => {
    const col = 1 + i;
    const c1 = d.getCell(3, col); c1.value = k[0];
    c1.font = { bold: true, size: 9, color: { argb: 'FF8A8577' } };
    const c2 = d.getCell(4, col); c2.value = k[1]; c2.numFmt = k[2];
    c2.font = { bold: true, size: 14 };
  });

  // Tabla ABC (gasto por producto)
  const abc = [...lineas].sort((a, b) => b.total - a.total);
  let r = 6;
  d.getCell(r, 1).value = 'ANÁLISIS ABC';
  d.getCell(r, 1).font = { bold: true, color: { argb: 'FF01696F' } };
  r++;
  ['Producto', 'Gasto', '% total', 'Clase'].forEach((h, i) => {
    const c = d.getCell(r, 1 + i);
    c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF01696F' } };
  });
  let acc = 0;
  abc.forEach(x => {
    r++;
    const pct = x.total / totalGasto * 100;
    const prev = acc; acc += pct;
    const clase = prev < 80 ? 'A' : (prev < 95 ? 'B' : 'C');
    d.getCell(r, 1).value = x.producto;
    d.getCell(r, 2).value = x.total; d.getCell(r, 2).numFmt = eur;
    d.getCell(r, 3).value = pct / 100; d.getCell(r, 3).numFmt = '0.0%';
    d.getCell(r, 4).value = clase;
  });

  // Alertas de stock con semáforo (color de celda)
  r += 2;
  d.getCell(r, 1).value = 'ALERTAS DE STOCK';
  d.getCell(r, 1).font = { bold: true, color: { argb: 'FF01696F' } };
  r++;
  ['Producto', 'Stock', 'Mínimo', 'Estado'].forEach((h, i) => {
    const c = d.getCell(r, 1 + i);
    c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF01696F' } };
  });
  inv.forEach(x => {
    r++;
    const estado = x.stock < x.minimo ? 'FFC0392B' : (x.stock < x.minimo * 1.5 ? 'FFE08E0B' : 'FF27AE60');
    d.getCell(r, 1).value = x.producto;
    d.getCell(r, 2).value = x.stock;
    d.getCell(r, 3).value = x.minimo;
    const est = d.getCell(r, 4);
    est.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: estado } };
  });

  d.columns.forEach(c => { c.width = 18; });

  // ---------- HOJA 2: GASTOS MENSUALES + GRÁFICO DE PUNTOS ----------
  const g = wb.addWorksheet('Gastos mensuales');
  g.getCell('A1').value = 'Mes';
  g.getCell('B1').value = 'Gasto (€)';
  g.getRow(1).font = { bold: true };
  meses.forEach((m, i) => {
    g.getCell(i + 2, 1).value = i + 1;        // eje X numérico (1..12)
    g.getCell(i + 2, 2).value = gastoMes[i];  // eje Y (€)
    g.getCell(i + 2, 2).numFmt = eur;
  });

  // Gráfico de dispersión (puntos) — API no oficial de ExcelJS
  try {
    g.addChart?.({
      type: 'scatter',
      title: { name: 'Gasto mensual' },
      series: [{
        name: 'Gasto real',
        xData: `'Gastos mensuales'!$A$2:$A$13`,
        yData: `'Gastos mensuales'!$B$2:$B$13`,
      }],
      position: { from: { col: 3, row: 1 }, to: { col: 12, row: 20 } },
    });
  } catch (e) {
    console.warn('No se pudo insertar el gráfico:', e);
  }

  // ---------- DESCARGA ----------
  const hoy = new Date().toISOString().slice(0, 10);
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `control-gasto-limpieza-${hoy}.xlsx`;
  a.click();
  URL.revokeObjectURL(a.href);
}
function initExportCsv() {
    const btn = document.getElementById("exportarCsv");
    if (!btn) return;
    btn.addEventListener("click", exportarCSV);
}

// Hace que TODOS los paneles se puedan plegar/desplegar al pulsar en su
// cabecera (o con Enter/espacio). Arrancan siempre replegados (ver la clase
// "is-collapsed" en el HTML de cada panel-body) y cada uno se abre solo al
// pulsarlo; no afecta a los controles (selects, botones) que haya en la
// misma cabecera fuera del bloque de titulo ".panel-toggle".
function initPanelesDesplegables() {
    document.querySelectorAll(".panel-toggle").forEach(function (toggle) {
        const panel = toggle.closest(".panel");
        const body = panel ? panel.querySelector(".panel-body") : null;
        if (!body) return;
        function alternar() {
            const expandir = body.classList.contains("is-collapsed");
            body.classList.toggle("is-collapsed", !expandir);
            toggle.setAttribute("aria-expanded", expandir ? "true" : "false");
        }
        toggle.addEventListener("click", alternar);
        toggle.addEventListener("keydown", function (e) {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); alternar(); }
        });
    });
}

// ─── Inicio ───────────────────────────────────────────────────────────────────

productos.forEach(prod => crearFilaProducto(prod));
productos.forEach(prod => crearFilaReporte(prod));
initTheme();
initPeriodo();
initAddRow();
initExportCsv();
initPanelesDesplegables();
initSincronizacionStockAlAbrirReporte();
initPedidos();
renderPedidos();
refrescarDashboard();
// La conexión con la base de datos ya NO se hace aquí al arrancar, sino
// únicamente después de iniciar sesión (ver onAuthStateChanged más abajo).
let nubeIniciadaTrasLogin = false;

// ===== REPORTE SEMANAL =====
const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbx-RFB7T2ZnDsKzYjdE4g4in2YeNCfG6tOTAKGL7RFMSHs58JQZE72EcNd2Iy6iwamy3A/exec';
// Se expone en window para que js/fases/fase5-informe-pdf.js pueda leer el
// historico real desde Google Sheets sin duplicar la URL.
window.APPS_SCRIPT_URL = APPS_SCRIPT_URL;

function crearFilaReporte(prod) {
  if (!reporteBody) return;
  const tr = document.createElement("tr");
  tr.dataset.id = prod.id;
  tr.innerHTML = `
  <td>${escaparHTML(prod.producto) || 'Producto sin nombre'}</td>
  <td>${escaparHTML(prod.categoria)}</td>
  <td class="rep-stock-actual">${formatNumber(prod.stock)}</td>
  <td><input type="number" class="rep-existencias-input" min="0" step="1" placeholder="quedan\u2026" style="width:100px;"></td>
  <td><input type="number" class="rep-unidades-input" min="0" step="1" value="0" data-aplicado="0" style="width:100px;"></td>
  `;
  reporteBody.appendChild(tr);

  // Columna "Existencias en stock": al escribir las unidades que quedan
  // fisicamente, calculamos automaticamente las gastadas = stock - existencias.
  // Importante: leemos prod.stock EN EL MOMENTO de escribir (no al crear la
  // fila), porque el stock puede haber cambiado mientras tanto (pedidos
  // recibidos, ediciones manuales...); si no, se compara contra un stock
  // "teorico" desactualizado y los numeros no cuadran con el fisico real.
  const existInput = tr.querySelector(".rep-existencias-input");
  const gastInput = tr.querySelector(".rep-unidades-input");
  if (existInput && gastInput) {
    existInput.addEventListener("input", function () {
      if (existInput.value === "") return; // vacio: no toca el campo de gastadas
      const stockActual = Number(prod.stock) || 0;
      let quedan = parseInt(existInput.value) || 0;
      if (quedan < 0) quedan = 0;
      if (quedan > stockActual) quedan = stockActual; // no puede quedar mas de lo que hay
      existInput.value = quedan;
      gastInput.value = Math.max(0, stockActual - quedan);
    });
  }

  // Nota: el stock NO se descuenta mientras escribes. El campo solo anota las
  // unidades gastadas; el descuento real se aplica al pulsar "Enviar reporte"
  // y unicamente si el guardado se confirma correctamente.
}

function actualizarStockEnTablaReporte() {
  if (!reporteBody) return;
  productos.forEach(prod => {
    const tr = reporteBody.querySelector(`tr[data-id="${prod.id}"]`);
    if (tr) {
      const celda = tr.querySelector('.rep-stock-actual');
      if (celda) celda.textContent = formatNumber(prod.stock);
    }
  });
}

// Inicializa la fecha y semana del reporte
window.addEventListener('DOMContentLoaded', () => {
  const hoy = new Date();
  const repFecha = document.getElementById('rep-fecha');
  const repAnio = document.getElementById('rep-anio');
  const repSemana = document.getElementById('rep-semana');
  if (repFecha) repFecha.value = hoy.toISOString().split('T')[0];
  if (repAnio) repAnio.value = hoy.getFullYear();
  if (repSemana) {
    repSemana.value = numeroSemanaISO(hoy);
  }
});

// Número de semana según el estándar ISO 8601 (semana empieza en lunes; la
// semana 1 es la que contiene el primer jueves del año). Es el criterio que
// usan los calendarios europeos.
function numeroSemanaISO(fecha) {
  const d = new Date(Date.UTC(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()));
  const diaSemana = d.getUTCDay() || 7; // lunes=1 ... domingo=7
  d.setUTCDate(d.getUTCDate() + 4 - diaSemana); // jueves de esta semana
  const inicioAnio = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - inicioAnio) / 86400000) + 1) / 7);
}

// Guarda (o reemplaza, si ya existia) el reporte de una semana en el
// historico local, para poder listar todas las semanas registradas
// aunque no haya conexion con Google Sheets.
function guardarReporteSemanalLocal(payload) {
  let historico = [];
  try {
    const raw = localStorage.getItem(REPORTES_SEMANALES_KEY);
    historico = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(historico)) historico = [];
  } catch (e) { historico = []; }

  historico = historico.filter(r => !(r.anio === payload.anio && r.semana === payload.semana));
  historico.push(payload);
  historico.sort((a, b) => (a.anio - b.anio) || (a.semana - b.semana));
  localStorage.setItem(REPORTES_SEMANALES_KEY, JSON.stringify(historico));
}

// Envia a Google Sheets, en el momento, la entrada de un pedido recien
// registrado (en vez de esperar a que alguien rellene y envie el reporte
// semanal de consumo, que puede tardar dias). Se manda como una fila mas
// del historico, con el stock real de la app en este momento (stockFisico)
// y el que habia antes del pedido (stockTeorico), para que quede un rastro
// fiel de por que cambio.
async function enviarEntradaPedidoASheets(pedido, prod, stockAntes) {
  const hoy = new Date();
  const payload = {
    fecha: hoy.toISOString().split('T')[0],
    anio: hoy.getFullYear(),
    semana: numeroSemanaISO(hoy),
    reportes: [{
      producto: prod.producto,
      categoria: prod.categoria,
      proveedor: '',
      stockFisico: prod.stock,
      stockTeorico: stockAntes,
      entradasSemana: pedido.cantidad,
      salidasSemana: 0,
      observaciones: 'Pedido registrado'
    }]
  };

  try {
    const res = await fetch(APPS_SCRIPT_URL, { method: 'POST', body: JSON.stringify(payload) });
    const data = await res.json();
    if (data.resultado === 'ok') {
      // Se busca el pedido por id en el array ACTUAL de pedidos (en vez de
      // mutar directamente la referencia capturada al empezar) porque, en
      // el tiempo que ha tardado este envio, la sincronizacion en tiempo
      // real con Firebase puede haber reemplazado ese array entero.
      const actual = pedidos.find(pe => pe.id === pedido.id);
      if (actual) actual.entradaReportada = true;
      guardarPedidos();
    }
  } catch (e) {
    // Sin conexion: el pedido se queda marcado como pendiente
    // (entradaReportada sigue en false) y se reportara igualmente la
    // proxima vez que se envie el reporte semanal.
    console.warn('[enviarEntradaPedidoASheets] No se pudo enviar la entrada a Sheets; se reportara en el proximo reporte semanal.', e);
  }
}

async function enviarReporteSemanal() {
  if (!reporteBody) { mostrarNotificacion('No se encontró la tabla de reporte.', 'error'); return; }

  const filas = Array.from(reporteBody.querySelectorAll('tr')).map(tr => {
    const id = tr.dataset.id;
    const prod = productos.find(p => p.id === id);
    const input = tr.querySelector('.rep-unidades-input');
    const existInput = tr.querySelector('.rep-existencias-input');
    const unidades = input ? Math.max(0, parseInt(input.value) || 0) : 0;
    // Si has contado y escrito lo que queda fisicamente, esa es la cifra de
    // verdad; si algun reporte anterior no llego a aplicarse bien (p.ej. por
    // un fallo de conexion), este recuento corrige el stock de la app en vez
    // de arrastrar el error semana tras semana.
    const quedan = existInput && existInput.value !== '' ? Math.max(0, parseInt(existInput.value) || 0) : null;
    // Pedidos de este producto que ya subieron el stock local pero que
    // todavia no se han reflejado como "Entradas Semana" en ningun reporte
    // enviado a Sheets.
    const pedidosPendientes = prod ? pedidos.filter(pe => pe.productoId === prod.id && !pe.entradaReportada) : [];
    const entradas = pedidosPendientes.reduce((s, pe) => s + (Number(pe.cantidad) || 0), 0);
    return { prod, unidades, input, existInput, quedan, entradas, pedidosPendientes };
  }).filter(f => f.prod && (f.unidades > 0 || f.entradas > 0));

  if (filas.length === 0) { mostrarNotificacion('Indica las unidades gastadas de al menos un producto.', 'error'); return; }

  const estado = document.getElementById('rep-estado');
  if (estado) {
    estado.textContent = 'Enviando...';
    estado.style.color = 'var(--color-warning)';
  }

  const reportes = filas.map(f => {
    const antes = Number(f.prod.stock) || 0;
    // Si se ha contado y escrito lo que queda fisicamente ("existencias en
    // stock"), ese es el numero real y es el que se aplica localmente (ver
    // mas abajo, "f.quedan !== null"). Aqui se manda exactamente el mismo
    // valor a Sheets: recalcularlo como antes-unidades en vez de usar
    // f.quedan directamente podia dar un stockFisico distinto del que
    // terminaba teniendo la app (p.ej. si el stock cambiaba entre escribir
    // el recuento y pulsar "Enviar", por un pedido de por medio), y eso
    // descuadraba la hoja frente a lo que mostraba la pagina.
    const despues = f.quedan !== null ? f.quedan : Math.max(0, antes - f.unidades);
    return {
      producto: f.prod.producto,
      categoria: f.prod.categoria,
      proveedor: '',
      stockFisico: despues,   // stock que queda tras descontar lo gastado
      stockTeorico: antes,    // stock que había antes de descontar
      entradasSemana: f.entradas,
      salidasSemana: f.unidades,
      observaciones: ''
    };
  });

  const payload = {
    fecha: document.getElementById('rep-fecha').value,
    anio: parseInt(document.getElementById('rep-anio').value),
    semana: parseInt(document.getElementById('rep-semana').value),
    reportes
  };

  try {
    const res = await fetch(APPS_SCRIPT_URL, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.resultado === 'ok') {
      if (estado) {
        estado.textContent = `Guardado correctamente (${data.filas} productos)`;
        estado.style.color = 'var(--color-success)';
      }
      // Envío confirmado: ahora sí descontamos el stock de cada producto
      // y guardamos la semana en el historico local.
      guardarReporteSemanalLocal(payload);
      filas.forEach(f => {
        f.prod.stock = f.quedan !== null ? f.quedan : Math.max(0, (Number(f.prod.stock) || 0) - f.unidades);
        // Estos pedidos ya quedaron reflejados como entrada en este reporte:
        // no deben volver a contarse en el siguiente envio. Se marcan por id
        // en el array actual de pedidos, por si la sincronizacion en tiempo
        // real con Firebase lo reemplazo mientras se esperaba esta respuesta.
        f.pedidosPendientes.forEach(pe => {
          const actual = pedidos.find(p => p.id === pe.id);
          if (actual) actual.entradaReportada = true;
        });
        f.input.value = '0';
        f.input.dataset.aplicado = '0';
        if (f.existInput) f.existInput.value = '';
      });
      guardarProductos();
      guardarPedidos();
      refrescarDashboard();
    } else {
      if (estado) {
        estado.textContent = 'Error: ' + data.mensaje;
        estado.style.color = 'var(--color-error)';
      }
    }
  } catch(e) {
    if (estado) {
      estado.textContent = 'Error de conexión';
      estado.style.color = 'var(--color-error)';
    }
  } finally {
    // Google Sheets es la fuente de verdad: releemos el stock desde alli
    // pase lo que pase con la confirmacion del envio (si la fila SI llego a
    // guardarse en la hoja aunque la respuesta al navegador fallara, esto
    // corrige el stock igualmente en vez de dejarlo desfasado).
    sincronizarStockDesdeSheets();
  }
}

function normalizarNombreProducto(s) {
  return (s || '').toString().trim().toLowerCase();
}

// Lee el historico de reportes semanales desde Google Sheets (fuente de
// verdad) y actualiza el stock de cada producto con el ultimo "Stock Fisico"
// registrado para el, en vez de fiarse solo de los calculos locales. Asi el
// stock de la app se autocorrige automaticamente aunque algun envio anterior
// no se hubiera confirmado bien en el navegador.
async function sincronizarStockDesdeSheets() {
  const estado = document.getElementById('rep-sync-estado');
  try {
    const res = await fetch(APPS_SCRIPT_URL + '?action=historico');
    const data = await res.json();
    if (!data || data.resultado !== 'ok' || !Array.isArray(data.reportes)) {
      console.warn('[sincronizarStockDesdeSheets] Respuesta inesperada del Apps Script:', data);
      throw new Error('Respuesta inesperada del Apps Script');
    }

    // Diagnostico: dejamos ver en la consola exactamente que trae cada fila,
    // para poder detectar si el Apps Script cambia de nombre algun campo.
    console.log('[sincronizarStockDesdeSheets] filas recibidas:', data.reportes.length,
      data.reportes.length ? 'ejemplo de la primera fila: ' + JSON.stringify(data.reportes[0]) : '(historico vacio)');

    // Orden cronologico para poder quedarnos con el ultimo dato de cada producto.
    const filas = data.reportes.slice().sort((a, b) =>
      ((Number(a.anio) || 0) - (Number(b.anio) || 0)) ||
      ((Number(a.semana) || 0) - (Number(b.semana) || 0)) ||
      String(a.fecha || '').localeCompare(String(b.fecha || ''))
    );

    // Cada pedido (enviarEntradaPedidoASheets) y cada reporte semanal
    // (enviarReporteSemanal) queda registrado en Sheets con el stock real
    // que tenia la app en ese momento. Eso significa que el ULTIMO evento de
    // cada producto es sencillamente el dato mas fiable que existe: no hace
    // falta calcular ninguna "correccion" sobre el stock local, basta con
    // copiarlo tal cual.
    const filasConStock = filas.filter(r => r.stockFisico !== undefined && r.stockFisico !== null && r.stockFisico !== '');
    const ultimoPorProducto = {};
    filasConStock.forEach(r => {
      const clave = normalizarNombreProducto(r.producto);
      if (!clave) return;
      ultimoPorProducto[clave] = Number(r.stockFisico) || 0;
    });

    // Nota: no se le suma nada por pedidos "todavia no confirmados en
    // Sheets". Se probo esa idea y resulto ser el propio origen de
    // descuadres: el marcador que dice si un pedido ya se confirmo puede
    // quedarse atascado en falso por una carrera con la sincronizacion en
    // tiempo real con Firebase, y entonces ese pedido se sumaba aqui para
    // siempre, aunque su envio a Sheets SI hubiera funcionado. Es mas
    // seguro confiar sin mas en el ultimo dato de Sheets: si algun pedido
    // se registro justo antes de sincronizar y su envio a Sheets todavia no
    // ha terminado, esta sincronizacion no lo vera -- pero se corrige solo
    // en cuanto ese envio termine y se vuelva a sincronizar.
    let algunCambio = false;
    let algunProductoCoincidido = false;
    productos.forEach(prod => {
      const clave = normalizarNombreProducto(prod.producto);
      if (!(clave in ultimoPorProducto)) return;
      algunProductoCoincidido = true;

      const nuevoStock = ultimoPorProducto[clave];
      if (nuevoStock !== (Number(prod.stock) || 0)) {
        prod.stock = nuevoStock;
        algunCambio = true;
      }
    });

    if (algunCambio) refrescarDashboard();

    // El fetch puede ir bien y aun asi no haber sincronizado nada de verdad;
    // en vez de decir siempre "sincronizado", distinguimos por que no cambio nada.
    if (estado) {
      if (filas.length === 0) {
        estado.textContent = 'Conectado a Google Sheets, pero todavía no hay ningún reporte semanal guardado.';
        estado.style.color = 'var(--color-warning)';
      } else if (filasConStock.length === 0) {
        estado.textContent = 'Conectado a Google Sheets, pero el histórico no trae el dato de stock físico (revisa la consola del navegador, F12).';
        estado.style.color = 'var(--color-warning)';
        console.warn('[sincronizarStockDesdeSheets] Ninguna fila del histórico trae "stockFisico". Revisa que el Apps Script devuelva ese campo en accion=historico. Primera fila:', data.reportes[0]);
      } else if (!algunProductoCoincidido) {
        estado.textContent = 'Conectado a Google Sheets, pero ningún nombre del histórico coincide con los productos actuales del inventario.';
        estado.style.color = 'var(--color-warning)';
        console.warn('[sincronizarStockDesdeSheets] Ningun producto local coincide por nombre con el historico. Nombres en el historico:', Object.keys(ultimoPorProducto), 'Nombres en el inventario:', productos.map(p => p.producto));
      } else {
        estado.textContent = 'Stock sincronizado con Google Sheets, ' + new Date().toLocaleTimeString('es-ES');
        estado.style.color = 'var(--color-success)';
      }
    }
    return true;
  } catch (err) {
    console.warn('No se pudo sincronizar el stock con Google Sheets:', err);
    if (estado) {
      estado.textContent = 'No se pudo sincronizar el stock con Google Sheets (sin conexión).';
      estado.style.color = 'var(--color-error)';
    }
    return false;
  }
}

// Sincroniza automaticamente el stock cada vez que se despliega el panel de
// "Reporte semanal", para que siempre se vea el dato mas reciente al usarlo.
function initSincronizacionStockAlAbrirReporte() {
  const seccion = document.getElementById('reporte');
  if (!seccion) return;
  const toggle = seccion.querySelector('.panel-toggle');
  const body = seccion.querySelector('.panel-body');
  if (!toggle || !body) return;
  function sincronizarSiSeAbre() {
    if (!body.classList.contains('is-collapsed')) sincronizarStockDesdeSheets();
  }
  toggle.addEventListener('click', sincronizarSiSeAbre);
  toggle.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') sincronizarSiSeAbre();
  });
}


// ========== FIREBASE AUTH ==========

function loginConFirebase() {
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errorEl = document.getElementById('loginError');
  const btn = document.getElementById('loginBtn');

  errorEl.style.display = 'none';
  btn.disabled = true;
  btn.textContent = 'Entrando...';

  if (typeof firebase === 'undefined' || !firebase.auth) {
    errorEl.textContent = 'Firebase Auth no disponible.';
    errorEl.style.display = 'block';
    btn.disabled = false;
    btn.textContent = 'Entrar';
    return;
  }

  firebase.auth().signInWithEmailAndPassword(email, password)
    .then(() => {
      btn.textContent = 'Entrar';
      btn.disabled = false;
    })
    .catch((error) => {
      btn.disabled = false;
      btn.textContent = 'Entrar';
      switch (error.code) {
        case 'auth/user-not-found':
        case 'auth/wrong-password':
        case 'auth/invalid-credential':
          errorEl.textContent = 'Correo o contrasena incorrectos.';
          break;
        case 'auth/invalid-email':
          errorEl.textContent = 'El correo no es valido.';
          break;
        case 'auth/too-many-requests':
          errorEl.textContent = 'Demasiados intentos. Espera un momento.';
          break;
        default:
          errorEl.textContent = 'Error: ' + error.message;
      }
      errorEl.style.display = 'block';
    });
}

function resetearPassword() {
  const email = document.getElementById('loginEmail').value.trim();
  const errorEl = document.getElementById('loginError');
  if (!email) {
    errorEl.textContent = 'Escribe tu correo primero para restablecer la contrasena.';
    errorEl.style.color = 'var(--color-error)';
    errorEl.style.display = 'block';
    return;
  }
  if (typeof firebase === 'undefined' || !firebase.auth) {
    errorEl.textContent = 'Firebase Auth no disponible.';
    errorEl.style.color = 'var(--color-error)';
    errorEl.style.display = 'block';
    return;
  }
  firebase.auth().sendPasswordResetEmail(email)
  .then(() => {
    errorEl.textContent = 'Te hemos enviado un correo para restablecer tu contrasena.';
    errorEl.style.color = 'var(--color-success)';
    errorEl.style.display = 'block';
  })
  .catch((error) => {
    if (error.code === 'auth/invalid-email') {
      errorEl.textContent = 'El correo no es valido.';
    } else if (error.code === 'auth/user-not-found') {
      errorEl.textContent = 'No existe ninguna cuenta con ese correo.';
    } else {
      errorEl.textContent = 'Error: ' + error.message;
    }
    errorEl.style.color = 'var(--color-error)';
    errorEl.style.display = 'block';
  });
}

// Iniciar sesion al pulsar Enter en los campos de login
['loginEmail', 'loginPassword'].forEach(function(id) {
  const campo = document.getElementById(id);
  if (campo) {
    campo.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        loginConFirebase();
      }
    });
  }
});

function cerrarSesion() {
  if (typeof firebase !== 'undefined' && firebase.auth) {
    firebase.auth().signOut();
  }
}

// Escuchar cambios de sesion
if (typeof firebase !== 'undefined') {
  firebase.auth().onAuthStateChanged((user) => {
    const overlay = document.getElementById('loginOverlay');
    const appShell = document.querySelector('.zoom-wrapper');
    if (user) {
      // Usuario logueado: ocultar login, mostrar app
      if (overlay) overlay.style.display = 'none';
      if (appShell) appShell.style.visibility = 'visible';
      // Conectamos con la base de datos SOLO tras iniciar sesión, y una sola
      // vez por sesión (onAuthStateChanged puede dispararse varias veces).
      if (!nubeIniciadaTrasLogin) {
        nubeIniciadaTrasLogin = true;
        cargarDatosDesdeNube();
        iniciarSincronizacionNube();
      }
    } else {
      // Sin sesion: mostrar login, ocultar app
      if (overlay) overlay.style.display = 'flex';
      if (appShell) appShell.style.visibility = 'hidden';
    }
  });
}


// ═══════════════════════════════════════════════════════════════════════════
// PRESUPUESTO ESTIMADO SEGUN CONSUMO REAL
// Calcula un presupuesto anual aproximado por producto = consumo anual estimado
// x precio unitario medio de los pedidos reales (o costeBase si no hay pedidos).
// El consumo anual se puede rellenar poco a poco (p.ej. con datos del año pasado).
// ═══════════════════════════════════════════════════════════════════════════
function precioMedioReal(prod) {
  // Precio unitario medio ponderado a partir de los pedidos reales del producto.
  if (typeof pedidos === "undefined" || !Array.isArray(pedidos)) return Number(prod.costeBase) || 0;
  const suyos = pedidos.filter(pe => pe.productoId === prod.id || pe.producto === prod.producto);
  let unidades = 0, importe = 0;
  suyos.forEach(pe => {
    const c = Number(pe.cantidad) || 0;
    const p = Number(pe.precioUnitario) || 0;
    unidades += c; importe += c * p;
  });
  if (unidades > 0) return importe / unidades;
  return Number(prod.costeBase) || 0;
}

function renderPresupuestoEstimado() {
  const body = document.getElementById("presupuestoEstimadoBody");
  if (!body) return;
  body.innerHTML = "";
  let totalAnual = 0;
  let algunDato = false;
  productos.forEach(prod => {
    const consumo = Number(prod.consumoAnual2025) || 0;
    const precio = precioMedioReal(prod);
    const estimado = consumo * precio;
    if (consumo > 0) { algunDato = true; totalAnual += estimado; }
    const tr = document.createElement("tr");
    tr.dataset.id = prod.id;
    const fuentePrecio = (typeof pedidos !== "undefined" && pedidos.some(pe => pe.productoId === prod.id || pe.producto === prod.producto))
      ? "media pedidos" : "coste base";
    tr.innerHTML = `
      <td>${escaparHTML(prod.producto) || 'Producto sin nombre'}</td>
      <td><input type="number" class="pe-consumo-input" min="0" step="1" value="${consumo || ''}" placeholder="0" style="width:110px;"></td>
      <td>${precio.toLocaleString("es-ES", {minimumFractionDigits: 2, maximumFractionDigits: 4})} &euro; <span style="color:var(--color-muted);font-size:11px;">(${fuentePrecio})</span></td>
      <td class="pe-estimado" style="font-weight:600;">${consumo > 0 ? formatNumber(estimado) + ' \u20ac' : 'N/D'}</td>
    `;
    const input = tr.querySelector(".pe-consumo-input");
    const celdaEstimado = tr.querySelector(".pe-estimado");
    // Mientras escribes: solo actualizamos el dato y el importe de ESTA fila,
    // sin reconstruir la tabla (asi el campo no pierde el foco en cada tecla).
    input.addEventListener("input", function () {
      const val = Math.max(0, parseInt(input.value) || 0);
      prod.consumoAnual2025 = val;
      if (celdaEstimado) celdaEstimado.textContent = val > 0 ? (formatNumber(val * precio) + " \u20ac") : "\u2014";
    });
    // Al salir del campo (o cambiar): guardamos y recalculamos el total.
    input.addEventListener("change", function () {
      if (typeof guardarProductos === "function") guardarProductos();
      renderPresupuestoEstimado();
    });
    body.appendChild(tr);
  });
  const totalEl = document.getElementById("presupuestoEstimadoTotal");
  if (totalEl) {
    totalEl.textContent = algunDato ? (formatNumber(totalAnual) + " \u20ac") : "Sin datos todavia";
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// RECOMENDACION DE PRESUPUESTO POR PERIODO
// A partir de un presupuesto disponible y un rango de mes+año (p.ej. "de
// ahora a enero de 2027"), reparte ese dinero entre los productos marcados
// para cubrir (se pueden quitar y poner con la casilla "Incluir"),
// priorizando los que tienen mas riesgo de quedarse sin stock (mismo
// criterio que la columna "Estado" del inventario), y calcula cuantas
// unidades corresponden al importe asignado.
// ═══════════════════════════════════════════════════════════════════════════
const RECOMENDACION_PRESUPUESTO_KEY = "inventarioLimpiezaRecomendacionPresupuesto";

function cargarRecomendacionPresupuestoGuardada() {
  try {
    const raw = localStorage.getItem(RECOMENDACION_PRESUPUESTO_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    return null;
  }
}

function guardarRecomendacionPresupuestoInput(datos) {
  try {
    localStorage.setItem(RECOMENDACION_PRESUPUESTO_KEY, JSON.stringify(datos));
  } catch (err) {
    console.error("No se pudo guardar la configuracion de recomendacion de presupuesto:", err);
  }
}

// Numero de meses entre (anioDesde, mesDesde) y (anioHasta, mesHasta), ambos incluidos.
function mesesEnPeriodo(anioDesde, mesDesde, anioHasta, mesHasta) {
  const total = (anioHasta * 12 + mesHasta) - (anioDesde * 12 + mesDesde) + 1;
  return Math.max(0, total);
}

// Los precios de cada producto solo se guardan para 12 meses "tipo" (Enero..Diciembre),
// asi que un periodo que cruza de año (p.ej. Nov 2026 a Feb 2027) repite ese ciclo anual.
function necesidadPeriodoProducto(prod, anioDesde, mesDesde, anioHasta, mesHasta) {
  const numMeses = mesesEnPeriodo(anioDesde, mesDesde, anioHasta, mesHasta);
  let necesidad = 0;
  let unidades = 0;
  for (let k = 0; k < numMeses; k++) {
    const mesIdx = (mesDesde + k) % 12;
    const consumoMes = Number(prod.consumo) || 0;
    necesidad += consumoMes * (prod.preciosMensuales[mesIdx] || prod.costeBase || 0);
    unidades += consumoMes;
  }
  return { necesidad, unidades, numMeses };
}

const ORDEN_PREFERENCIA_MANUAL = { alta: 2, normal: 1, baja: 0 };

function calcularRecomendacionPresupuesto(presupuesto, anioDesde, mesDesde, anioHasta, mesHasta) {
  const lista = productos.map(prod => {
    const { necesidad, unidades } = necesidadPeriodoProducto(prod, anioDesde, mesDesde, anioHasta, mesHasta);
    const status = statusData(prod.stock, prod.minimo, prod.consumo);
    const preferencia = ["alta", "normal", "baja"].includes(prod.prioridadManual) ? prod.prioridadManual : "normal";
    const incluido = prod.incluidoRecomendacion !== false;
    return { prod, necesidad, unidades, status, preferencia, incluido };
  });

  const incluidos = lista.filter(item => item.incluido);
  const excluidos = lista.filter(item => !item.incluido);

  // 1º tu preferencia manual (alta > normal > baja); a igual preferencia, mas
  // urgente primero (estado critico/bajo/correcto); a igual estado, mayor necesidad primero.
  incluidos.sort((a, b) =>
    (ORDEN_PREFERENCIA_MANUAL[b.preferencia] - ORDEN_PREFERENCIA_MANUAL[a.preferencia]) ||
    (b.status.level - a.status.level) ||
    (b.necesidad - a.necesidad)
  );

  let restante = Math.max(0, Number(presupuesto) || 0);
  const resultado = incluidos.map(item => {
    const asignado = Math.min(item.necesidad, restante);
    restante -= asignado;
    const cobertura = item.necesidad > 0 ? (asignado / item.necesidad) * 100 : 100;
    // Precio medio del periodo para saber cuantas unidades compra el importe asignado.
    const precioMedio = item.unidades > 0 ? item.necesidad / item.unidades : 0;
    const unidadesCubiertas = precioMedio > 0 ? asignado / precioMedio : 0;
    return Object.assign({}, item, { asignado, cobertura, unidadesCubiertas });
  });
  const necesidadTotal = incluidos.reduce((total, item) => total + item.necesidad, 0);
  return { resultado, excluidos, necesidadTotal, sobrante: restante };
}

function renderRecomendacionPresupuesto() {
  const body = document.getElementById("recomendacionPresupuestoBody");
  const resumen = document.getElementById("rpResumen");
  const inputPresupuesto = document.getElementById("rp-presupuesto");
  const selMesDesde = document.getElementById("rp-mes-desde");
  const selAnioDesde = document.getElementById("rp-anio-desde");
  const selMesHasta = document.getElementById("rp-mes-hasta");
  const selAnioHasta = document.getElementById("rp-anio-hasta");
  if (!body || !resumen || !inputPresupuesto || !selMesDesde || !selAnioDesde || !selMesHasta || !selAnioHasta) return;

  const presupuesto = Math.max(0, parseFloat(inputPresupuesto.value) || 0);
  const mesDesde = Number(selMesDesde.value);
  const anioDesde = Number(selAnioDesde.value);
  const mesHasta = Number(selMesHasta.value);
  const anioHasta = Number(selAnioHasta.value);

  guardarRecomendacionPresupuestoInput({ presupuesto, anioDesde, mesDesde, anioHasta, mesHasta });

  if (!productos.length) {
    body.innerHTML = "";
    resumen.textContent = "Añade productos al inventario para poder calcular una recomendación.";
    return;
  }

  const numMeses = mesesEnPeriodo(anioDesde, mesDesde, anioHasta, mesHasta);
  if (numMeses <= 0) {
    body.innerHTML = "";
    resumen.textContent = "El mes/año \"Hasta\" debe ser igual o posterior al \"Desde\".";
    return;
  }

  const { resultado, excluidos, necesidadTotal, sobrante } =
    calcularRecomendacionPresupuesto(presupuesto, anioDesde, mesDesde, anioHasta, mesHasta);

  body.innerHTML = "";
  const OPCIONES_PREFERENCIA = [
    { valor: "alta", texto: "Alta, priorizar" },
    { valor: "normal", texto: "Normal, automática" },
    { valor: "baja", texto: "Baja, dejar para el final" }
  ];

  function pintarFila(item, incluido) {
    const tr = document.createElement("tr");
    if (!incluido) tr.style.opacity = "0.55";
    const coberturaTexto = incluido ? (item.necesidad > 0 ? `${Math.round(item.cobertura)}%` : "N/D") : "Excluido";
    const necesidadTexto = item.necesidad > 0
      ? `${formatCurrency(item.necesidad)}<br><span style="font-size:11px;color:var(--color-muted);">${formatNumber(item.unidades)} uds.</span>`
      : "N/D";
    const asignadoTexto = incluido && item.asignado > 0
      ? `${formatCurrency(item.asignado)}<br><span style="font-size:11px;color:var(--color-muted);">~${formatNumber(item.unidadesCubiertas)} uds.</span>`
      : "N/D";
    tr.innerHTML = `
      <td style="text-align:center;"><input type="checkbox" class="rp-incluir-check" ${incluido ? "checked" : ""}></td>
      <td><span class="status-chip ${item.status.cls}">${item.status.text}</span></td>
      <td>${escaparHTML(item.prod.producto) || "Producto sin nombre"}</td>
      <td>${escaparHTML(item.prod.categoria) || "N/D"}</td>
      <td>
        <select class="rp-preferencia-select" ${incluido ? "" : "disabled"}>
          ${OPCIONES_PREFERENCIA.map(op => `<option value="${op.valor}" ${op.valor === item.preferencia ? "selected" : ""}>${op.texto}</option>`).join("")}
        </select>
      </td>
      <td>${necesidadTexto}</td>
      <td style="font-weight:600;">${asignadoTexto}</td>
      <td>${coberturaTexto}</td>
    `;
    const checkbox = tr.querySelector(".rp-incluir-check");
    checkbox.addEventListener("change", function () {
      item.prod.incluidoRecomendacion = checkbox.checked;
      if (typeof guardarProductos === "function") guardarProductos();
      renderRecomendacionPresupuesto();
    });
    const select = tr.querySelector(".rp-preferencia-select");
    select.addEventListener("change", function () {
      item.prod.prioridadManual = select.value;
      if (typeof guardarProductos === "function") guardarProductos();
      renderRecomendacionPresupuesto();
    });
    body.appendChild(tr);
  }

  resultado.forEach(item => pintarFila(item, true));
  excluidos.forEach(item => pintarFila(item, false));

  const porcentajeCubierto = necesidadTotal > 0 ? Math.min(100, (presupuesto / necesidadTotal) * 100) : 100;
  const mesesTexto = numMeses <= 1
    ? `${meses[mesDesde]} ${anioDesde}`
    : `${meses[mesDesde]} ${anioDesde} a ${meses[mesHasta]} ${anioHasta} (${numMeses} meses)`;
  const nota = excluidos.length > 0
    ? ` (${excluidos.length} producto${excluidos.length === 1 ? "" : "s"} excluido${excluidos.length === 1 ? "" : "s"} del reparto)`
    : "";

  if (presupuesto <= 0) {
    resumen.innerHTML = `Necesidad estimada para <strong>${mesesTexto}</strong>: <strong>${formatCurrency(necesidadTotal)}</strong>${nota}. Introduce el presupuesto disponible para ver como repartirlo entre los productos.`;
  } else if (presupuesto >= necesidadTotal) {
    resumen.innerHTML = `Con <strong>${formatCurrency(presupuesto)}</strong> cubres el 100% de la necesidad estimada para <strong>${mesesTexto}</strong> (${formatCurrency(necesidadTotal)})${nota}. Te sobrarían <strong>${formatCurrency(sobrante)}</strong>.`;
  } else {
    resumen.innerHTML = `Con <strong>${formatCurrency(presupuesto)}</strong> cubres el <strong>${Math.round(porcentajeCubierto)}%</strong> de la necesidad estimada para <strong>${mesesTexto}</strong> (${formatCurrency(necesidadTotal)})${nota}. Se ha priorizado a los productos con mayor riesgo de rotura de stock.`;
  }
}

function inicializarRecomendacionPresupuesto() {
  const selMesDesde = document.getElementById("rp-mes-desde");
  const selAnioDesde = document.getElementById("rp-anio-desde");
  const selMesHasta = document.getElementById("rp-mes-hasta");
  const selAnioHasta = document.getElementById("rp-anio-hasta");
  const inputPresupuesto = document.getElementById("rp-presupuesto");
  if (!selMesDesde || !selAnioDesde || !selMesHasta || !selAnioHasta || !inputPresupuesto) return;

  selMesDesde.innerHTML = meses.map((m, i) => `<option value="${i}">${m}</option>`).join("");
  selMesHasta.innerHTML = meses.map((m, i) => `<option value="${i}">${m}</option>`).join("");
  let opcionesAnio = "";
  for (let a = yearMin; a <= yearMax; a++) opcionesAnio += `<option value="${a}">${a}</option>`;
  selAnioDesde.innerHTML = opcionesAnio;
  selAnioHasta.innerHTML = opcionesAnio;

  const guardado = cargarRecomendacionPresupuestoGuardada();
  const hoy = new Date();
  const mesActual = hoy.getMonth();
  const anioActual = hoy.getFullYear();

  inputPresupuesto.value = guardado && guardado.presupuesto ? guardado.presupuesto : "";
  selMesDesde.value = String(guardado && guardado.mesDesde != null ? guardado.mesDesde : mesActual);
  selAnioDesde.value = String(guardado && guardado.anioDesde != null ? guardado.anioDesde : anioActual);
  selMesHasta.value = String(guardado && guardado.mesHasta != null ? guardado.mesHasta : 11);
  selAnioHasta.value = String(guardado && guardado.anioHasta != null ? guardado.anioHasta : anioActual);

  inputPresupuesto.addEventListener("input", renderRecomendacionPresupuesto);
  [selMesDesde, selAnioDesde, selMesHasta, selAnioHasta].forEach(sel => {
    sel.addEventListener("change", renderRecomendacionPresupuesto);
  });

  renderRecomendacionPresupuesto();
}

document.addEventListener("DOMContentLoaded", function () {
  inicializarRecomendacionPresupuesto();
  renderPresupuestoEstimado();
});
