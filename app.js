const TABS = { pedidos: "Pedidos", produccion: "Producción", cuentas: "Cuentas", estadisticas: "Estadísticas" };
const STATUSES = [
  { key: "made", done: "Hecho", todo: "Falta hornear" },
  { key: "delivered", done: "Entregado", todo: "Por entregar" },
  { key: "paid", done: "Pagado", todo: "Por cobrar" }
];
const PENDING = { all: "Todos", made: "Por hacer", delivered: "Por entregar", paid: "Por cobrar" };

let state = null;
const view = { done: false, date: "all", pending: "all", productionDate: "all", recipeOpen: false };

const $ = (selector, root = document) => root.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[c]));
const money = value => (value < 0 ? "-$" : "$") + Math.abs(Math.round(value || 0)).toLocaleString("es-CL");
const number = (value, digits = 2) => Number(value).toLocaleString("es-CL", { maximumFractionDigits: digits });
const plural = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;
const sum = (list, get) => list.reduce((total, item) => total + get(item), 0);

// Fecha local en formato AAAA-MM-DD (toISOString usa UTC y de noche adelanta el día).
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dateLabel(iso) {
  if (!iso) return "Sin fecha";
  const d = new Date(`${iso}T12:00:00`);
  const options = { day: "numeric", month: "short" };
  if (d.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
  return d.toLocaleDateString("es-CL", options).replace(".", "");
}
const deliveryDates = orders => [...new Set(orders.map(o => o.deliveryDate))].sort();
function dateOptions(dates, selected, allLabel) {
  return `<option value="all">${allLabel}</option>` + dates.map(d => `<option value="${esc(d)}" ${d === selected ? "selected" : ""}>${esc(dateLabel(d))}</option>`).join("");
}

const packUnits = packs => sum(FORMATS, f => f * (Number(packs?.[f]) || 0));
const packPrice = (packs, prices) => sum(FORMATS, f => (Number(prices[f]) || 0) * (Number(packs?.[f]) || 0));
const packLabel = packs => FORMATS.filter(f => packs?.[f] > 0).map(f => `${packs[f]} × ${f === 1 ? "1 galleta" : `caja de ${f}`}`).join(", ");
const orderDetail = o => (o.packs && packLabel(o.packs)) || o.product || "Pedido";

/* ---------- Pedidos ---------- */
// Completado = hecho, entregado y pagado: pasa a su propia pestaña.
const isDone = o => STATUSES.every(s => o[s.key]);

function ordersView() {
  const orders = state.orders.filter(o => isDone(o) === view.done);
  const dates = deliveryDates(orders);
  if (view.date !== "all" && !dates.includes(view.date)) view.date = "all";
  const inDate = orders.filter(o => view.date === "all" || o.deliveryDate === view.date);
  // Los completados no tienen nada pendiente: sin chips y con lo más reciente arriba.
  const list = view.done
    ? inDate.sort((a, b) => b.deliveryDate.localeCompare(a.deliveryDate))
    : inDate
      .filter(o => view.pending === "all" || !o[view.pending])
      .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));

  const doneCount = state.orders.filter(isDone).length;
  const tabs = [[false, "Activos", state.orders.length - doneCount], [true, "Completados", doneCount]]
    .map(([done, label, count]) => `<button class="chip" data-done="${done}" aria-pressed="${view.done === done}">${label} <b>${count}</b></button>`)
    .join("");

  const chips = Object.entries(PENDING).map(([key, label]) => {
    const count = inDate.filter(o => key === "all" || !o[key]).length;
    return `<button class="chip" data-pending="${key}" aria-pressed="${view.pending === key}">${label} <b>${count}</b></button>`;
  }).join("");

  let empty = "No hay pedidos con este filtro.";
  if (!state.orders.length) empty = "Aún no hay pedidos.";
  else if (!orders.length) empty = view.done ? "Aún no hay pedidos completados." : "No quedan pedidos pendientes.";

  return `
    <div class="subtabs">${tabs}</div>
    ${view.done ? "" : `<button class="button primary" data-action="new-order">+ Nuevo pedido</button>`}
    <select id="date-filter" class="select" aria-label="Fecha de entrega">${dateOptions(dates, view.date, "Todas las fechas")}</select>
    ${view.done ? "" : `<div class="chips">${chips}</div>`}
    ${list.map(orderCard).join("") || `<p class="empty">${empty}</p>`}`;
}

function orderCard(o) {
  const toggles = STATUSES.map(s => `<button class="toggle ${o[s.key] ? "on" : ""}" data-toggle="${s.key}" data-id="${esc(o.id)}" aria-pressed="${o[s.key]}">${o[s.key] ? `✓ ${s.done}` : s.todo}</button>`).join("");
  return `
    <article class="card order">
      <button class="order-info" data-edit="${esc(o.id)}" aria-label="Editar pedido de ${esc(o.client)}">
        <span class="order-row"><strong>${esc(o.client)}</strong><strong>${money(o.amount)}</strong></span>
        <span class="order-row muted"><span>Entrega ${esc(dateLabel(o.deliveryDate))}</span><span>${esc(o.payMethod || "Pago sin indicar")}</span></span>
        <span>${esc(orderDetail(o))}</span>
        ${o.comment ? `<span class="comment">${esc(o.comment)}</span>` : ""}
        <span class="order-row muted"><span>${plural(o.units, "galleta", "galletas")}</span><span>Editar ›</span></span>
      </button>
      <div class="toggles">${toggles}</div>
    </article>`;
}

async function toggleStatus(id, key) {
  const order = state.orders.find(o => o.id === id);
  if (!order || order.saving) return;
  const before = { made: order.made, delivered: order.delivered, paid: order.paid, legacy: order.legacy };
  const wasDone = isDone(order);
  order[key] = !order[key];
  order.saving = true;
  render();
  // La primera vez que se toca un pedido antiguo se guardan sus tres estados juntos.
  const changes = order.legacy ? { made: order.made, delivered: order.delivered, paid: order.paid } : { [key]: order[key] };
  try {
    await db.updateOrder(id, changes);
    order.legacy = false;
    // La tarjeta desaparece de la lista actual: avisa a dónde se fue.
    if (isDone(order) !== wasDone) toast(`Pedido de ${order.client} movido a ${wasDone ? "Activos" : "Completados"}`);
  } catch (error) {
    Object.assign(order, before);
    toast(`No se guardó: ${error.message}`);
  }
  order.saving = false;
  render();
}

function openOrder(order) {
  const editing = !!order;
  const packs = Object.fromEntries(FORMATS.map(f => [f, Number(order?.packs?.[f]) || 0]));
  const prices = { ...state.prices };
  const oldOrder = editing && !order.packs;
  const missingPrices = FORMATS.some(f => !prices[f]);

  const sheet = openSheet(`
    <h2>${editing ? "Editar pedido" : "Nuevo pedido"}</h2>
    <form id="order-form">
      <label class="field">Cliente<input name="client" required autocomplete="off" value="${esc(order?.client)}"></label>

      <fieldset><legend>Galletas</legend>
        ${oldOrder ? `<p class="note">Pedido antiguo: ${esc(order.product)} (${plural(order.units, "galleta", "galletas")}). Se mantiene igual si no eliges formatos.</p>` : ""}
        ${FORMATS.map(f => `
          <div class="stepper">
            <span><b>${f === 1 ? "1 galleta" : `Caja de ${f}`}</b><small data-price-label="${f}"></small></span>
            <button type="button" data-step="-1" data-format="${f}" aria-label="Quitar formato ${f}">−</button>
            <output data-qty="${f}">0</output>
            <button type="button" data-step="1" data-format="${f}" aria-label="Agregar formato ${f}">+</button>
          </div>`).join("")}
      </fieldset>

      <details ${missingPrices ? "open" : ""}><summary>Precios por formato</summary>
        <div class="price-grid">${FORMATS.map(f => `<label class="field">${f === 1 ? "1 galleta" : `Caja de ${f}`}<input type="number" inputmode="numeric" min="0" data-price="${f}" value="${prices[f] || ""}" placeholder="$"></label>`).join("")}</div>
      </details>

      <label class="field">Total a cobrar <small id="units"></small><input name="amount" type="number" inputmode="numeric" min="0" required value="${editing ? order.amount : 0}"></label>
      <label class="field">Fecha de entrega<input name="deliveryDate" type="date" required value="${esc(editing ? order.deliveryDate : today())}"></label>

      <fieldset><legend>Medio de pago</legend>
        <div class="segmented">${["Efectivo", "Transferencia"].map(m => `<label><input type="radio" name="payMethod" value="${m}" ${order?.payMethod === m ? "checked" : ""} ${editing && !order.payMethod ? "" : "required"}><span>${m}</span></label>`).join("")}</div>
      </fieldset>

      <label class="field">Comentario <small>Opcional</small><textarea name="comment" rows="3">${esc(order?.comment)}</textarea></label>

      <p class="error" hidden></p>
      <button class="button primary">${editing ? "Guardar cambios" : "Guardar pedido"}</button>
      ${editing ? `<button type="button" class="button danger" data-delete>Eliminar pedido</button>` : ""}
    </form>`);

  const form = $("#order-form", sheet);
  let packsTouched = false;
  let pricesTouched = false;

  const refresh = recalculate => {
    FORMATS.forEach(f => {
      $(`[data-qty="${f}"]`, sheet).textContent = packs[f];
      $(`[data-price-label="${f}"]`, sheet).textContent = prices[f] ? money(prices[f]) : "sin precio";
    });
    const units = packsTouched || !oldOrder ? packUnits(packs) : order.units;
    $("#units", sheet).textContent = plural(units, "galleta", "galletas");
    if (recalculate && (packsTouched || !oldOrder)) form.amount.value = packPrice(packs, prices);
  };
  refresh(false);

  form.addEventListener("click", event => {
    const button = event.target.closest("[data-step]");
    if (!button) return;
    const f = button.dataset.format;
    packs[f] = Math.max(0, packs[f] + Number(button.dataset.step));
    packsTouched = true;
    refresh(true);
  });
  form.addEventListener("input", event => {
    const f = event.target.dataset.price;
    if (!f) return;
    prices[f] = Number(event.target.value) || 0;
    pricesTouched = true;
    // En un pedido ya guardado, cambiar la lista de precios no altera su total.
    refresh(!editing || packsTouched);
  });

  form.addEventListener("submit", event => {
    event.preventDefault();
    const keepOld = oldOrder && !packsTouched;
    if (!keepOld && !packUnits(packs)) return showError(form, "Elige al menos una galleta.");
    const data = {
      client: form.client.value.trim(),
      amount: Number(form.amount.value) || 0,
      deliveryDate: form.deliveryDate.value,
      payMethod: form.payMethod.value
    };
    if (!data.client) return showError(form, "Escribe el nombre del cliente.");
    // Solo se envía si cambió: así lo demás se guarda aunque falte la columna en Supabase.
    const comment = form.comment.value.trim();
    if (comment !== (order?.comment || "")) data.comment = comment;
    if (!keepOld) Object.assign(data, { packs, units: packUnits(packs), product: packLabel(packs) });

    submit(form, sheet, async () => {
      if (pricesTouched) await db.saveSettings({ prices });
      if (editing) {
        if (order.legacy) Object.assign(data, { made: order.made, delivered: order.delivered, paid: order.paid });
        await db.updateOrder(order.id, data);
      } else {
        await db.createOrder({ ...data, date: today(), made: false, delivered: false, paid: false });
      }
    });
  });

  $("[data-delete]", sheet)?.addEventListener("click", () => {
    if (!confirm(`¿Eliminar el pedido de ${order.client} por ${money(order.amount)}?`)) return;
    submit(form, sheet, () => db.deleteOrder(order.id));
  });
}

/* ---------- Producción ---------- */
function productionView() {
  const unmade = state.orders.filter(o => !o.made);
  const dates = deliveryDates(unmade);
  if (view.productionDate !== "all" && !dates.includes(view.productionDate)) view.productionDate = "all";
  const orders = unmade.filter(o => view.productionDate === "all" || o.deliveryDate === view.productionDate);

  const cookies = sum(orders, o => o.units);
  const exact = cookies / state.yieldPerBatch;
  const batches = Math.ceil(exact);
  const noUnits = orders.filter(o => !o.units).length;
  const recipe = state.ingredients.filter(i => i.perBatch > 0);

  return `
    <select id="production-date" class="select" aria-label="Qué pedidos calcular">${dateOptions(dates, view.productionDate, "Todos los pedidos por hacer")}</select>

    <section class="card hero">
      <span class="label">Masas a preparar</span>
      <span class="big">${batches}</span>
      <span>${batches === 1 ? "masa" : "masas"} · exacto: ${number(exact)}</span>
      <hr>
      <span><b>${plural(cookies, "galleta", "galletas")}</b> por hornear en ${plural(orders.length, "pedido", "pedidos")}</span>
    </section>
    ${noUnits ? `<p class="note warning">${plural(noUnits, "pedido no tiene", "pedidos no tienen")} cantidad de galletas. Edítalo en Pedidos para que cuente.</p>` : ""}

    <section class="card">
      <label class="inline">Galletas que rinde 1 masa<input id="yield" type="number" inputmode="numeric" min="1" step="1" value="${state.yieldPerBatch}"></label>
      <small class="muted">El teórico es 30.</small>
    </section>

    <section class="card">
      <h2>Ingredientes para ${plural(batches, "masa", "masas")}</h2>
      ${recipe.length ? `<ul class="list">${recipe.map(i => `<li><span>${esc(i.name)}</span><b>${quantity(i.perBatch * batches, i.unit)}</b></li>`).join("")}</ul>` : `<p class="muted">Agrega tu receta abajo para ver las cantidades.</p>`}
    </section>

    <details class="card" id="recipe" ${view.recipeOpen ? "open" : ""}>
      <summary>Editar receta (1 masa)</summary>
      ${state.ingredients.map(i => `<label class="inline">${esc(i.name)}<span class="with-unit"><input type="number" inputmode="decimal" min="0" step="any" data-recipe="${esc(i.id)}" value="${i.perBatch}"><em>${esc(i.unit)}</em></span></label>`).join("")}
      <small class="muted">Con 0, el ingrediente no aparece en la lista.</small>
      <button class="button" data-action="new-ingredient">+ Agregar ingrediente</button>
    </details>`;
}

function quantity(value, unit) {
  if (unit === "g" && value >= 1000) return `${number(value / 1000)} kg`;
  if (unit === "ml" && value >= 1000) return `${number(value / 1000)} l`;
  return `${number(value)} ${esc(unit)}`;
}

function openIngredient() {
  const sheet = openSheet(`
    <h2>Agregar ingrediente</h2>
    <form id="ingredient-form">
      <label class="field">Nombre<input name="name" required autocomplete="off"></label>
      <label class="field">Cantidad para 1 masa<input name="perBatch" type="number" inputmode="decimal" min="0" step="any" required></label>
      <label class="field">Unidad<select name="unit">${["g", "ml", "un", "kg", "l"].map(u => `<option>${u}</option>`).join("")}</select></label>
      <p class="error" hidden></p>
      <button class="button primary">Guardar</button>
    </form>`);
  const form = $("#ingredient-form", sheet);
  form.addEventListener("submit", event => {
    event.preventDefault();
    submit(form, sheet, () => db.createIngredient({ name: form.elements.name.value.trim(), unit: form.unit.value, perBatch: Number(form.perBatch.value) || 0 }));
  });
}

/* ---------- Cuentas ---------- */
function accountsView() {
  const total = sum(state.orders, o => o.amount);
  const paidOrders = state.orders.filter(o => o.paid);
  const paid = sum(paidOrders, o => o.amount);
  const byMethod = method => sum(paidOrders.filter(o => o.payMethod === method), o => o.amount);
  const unknown = byMethod("");
  const row = (label, value) => `<li><span>${label}</span><b>${money(value)}</b></li>`;
  const profit = paid - state.investment;
  const projected = total - state.investment;

  return `
    <section class="card hero ${profit < 0 ? "loss" : "gain"}">
      <span class="label">Ganancia neta hoy</span>
      <span class="big money">${money(profit)}</span>
      <span>Ya cobrado menos inversión</span>
      <hr>
      <span>Cuando paguen todos: <b>${money(projected)}</b></span>
    </section>

    <section class="card">
      <h2>Total vendido</h2>
      <p class="amount">${money(total)}</p>
      <ul class="list">${row("Ya pagado", paid)}${row("Falta por cobrar", total - paid)}</ul>
      <h3>Lo que ya entró</h3>
      <ul class="list">${row("Efectivo", byMethod("Efectivo"))}${row("Transferencia", byMethod("Transferencia"))}${unknown ? row("Sin indicar", unknown) : ""}</ul>
    </section>

    <section class="card">
      <h2>Inversión total</h2>
      <label class="field">Dinero gastado en insumos y cajas<input id="investment" type="number" inputmode="numeric" min="0" value="${state.investment}"></label>
      ${!state.investmentSaved && state.investment ? `<small class="muted">Sumado desde tu inventario anterior. Puedes corregirlo.</small>` : ""}
    </section>`;
}

/* ---------- General ---------- */
function currentTab() {
  const tab = location.hash.slice(1);
  return TABS[tab] ? tab : "pedidos";
}
function render() {
  if (!state) return;
  const tab = currentTab();
  $("#title").textContent = TABS[tab];
  document.querySelectorAll("#nav a").forEach(a => a.toggleAttribute("aria-current", a.hash === `#${tab}`));
  $("#content").innerHTML = { pedidos: ordersView, produccion: productionView, cuentas: accountsView, estadisticas: statisticsView }[tab]();
}

function openSheet(content) {
  const node = document.createElement("div");
  node.className = "backdrop";
  node.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><button type="button" class="close" aria-label="Cerrar">×</button>${content}</div>`;
  node.addEventListener("click", event => { if (event.target === node || event.target.closest(".close")) node.remove(); });
  document.body.appendChild(node);
  return node;
}
function showError(form, message) {
  const error = $(".error", form);
  error.textContent = message;
  error.hidden = false;
}
// Evita guardar dos veces y deja el formulario abierto si algo falla.
async function submit(form, sheet, action) {
  const buttons = form.querySelectorAll(".button");
  buttons.forEach(b => b.disabled = true);
  try {
    await action();
  } catch (error) {
    buttons.forEach(b => b.disabled = false);
    const reason = error instanceof MigrationNeeded ? "falta ejecutar supabase/migration.sql en Supabase." : error.message;
    return showError(form, `No se guardó: ${reason}`);
  }
  sheet.remove();
  await load();
}
function toast(message) {
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 4000);
}
async function save(action) {
  try { await action(); } catch (error) { toast(`No se guardó: ${error.message}`); }
  await load();
}

function message(html) {
  $("#content").innerHTML = `<div class="card">${html}</div>`;
}
async function load() {
  try {
    if (!cloud) throw new Error("Sin conexión con la base de datos. Revisa tu internet y recarga.");
    if (!(await db.hasSession())) return showLogin();
    state = await db.load();
    render();
  } catch (error) {
    console.error(error);
    if (error instanceof MigrationNeeded) return message(`<h2>Falta un paso</h2><p>Ejecuta <b>supabase/migration.sql</b> en Supabase (SQL Editor) y recarga la página. Tus pedidos no se borran.</p>`);
    if (state) return toast(`No se pudo actualizar: ${error.message}`);
    message(`<p>No se pudo cargar: ${esc(error.message)}</p>`);
  }
}
function showLogin() {
  if ($(".login")) return;
  const node = document.createElement("div");
  node.className = "login";
  node.innerHTML = `
    <form class="card">
      <h1>PufPu</h1>
      <label class="field">Correo<input name="email" type="email" autocomplete="username" required></label>
      <label class="field">Contraseña<input name="password" type="password" autocomplete="current-password" required></label>
      <p class="error" hidden></p>
      <button class="button primary">Entrar</button>
    </form>`;
  document.body.appendChild(node);
  const form = $("form", node);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    $(".error", form).hidden = true;
    try {
      await db.signIn(form.email.value.trim(), form.password.value);
      node.remove();
      await load();
    } catch (error) {
      showError(form, `No se pudo entrar: ${error.message}`);
    }
  });
}

$("#content").addEventListener("click", event => {
  const target = event.target.closest("button");
  if (!target) return;
  const { toggle, id, edit, pending, done, action, measure, bar } = target.dataset;
  if (toggle) toggleStatus(id, toggle);
  else if (done) { view.done = done === "true"; view.date = "all"; render(); }
  else if (edit) openOrder(state.orders.find(o => o.id === edit));
  else if (pending) { view.pending = pending; render(); }
  else if (measure || bar) {
    if (measure) statsView.measure = measure; else statsView.bar = bar;
    render();
    // Al redibujar se pierde el foco: se devuelve al botón tocado (teclado y lector de pantalla).
    $(measure ? `[data-measure="${measure}"]` : `[data-bar="${bar}"]`)?.focus({ preventScroll: true });
  }
  else if (action === "new-order") openOrder();
  else if (action === "new-ingredient") openIngredient();
});
$("#content").addEventListener("change", event => {
  const input = event.target;
  const value = Number(input.value);
  if (input.id === "date-filter") { view.date = input.value; render(); }
  else if (input.id === "production-date") { view.productionDate = input.value; render(); }
  else if (input.id === "stats-month") { statsView.month = input.value; statsView.bar = null; render(); }
  else if (input.id === "yield") {
    if (!(value > 0)) return render();
    save(() => db.saveSettings({ yieldPerBatch: value }));
  }
  else if (input.id === "investment") {
    if (input.value === "" || value < 0) return render();
    save(() => db.saveSettings({ investment: value }));
  }
  else if (input.dataset.recipe) save(() => db.updateIngredient(input.dataset.recipe, { recipeGrams: Math.max(0, value || 0) }));
});
// "toggle" no burbujea: se escucha en fase de captura.
$("#content").addEventListener("toggle", event => { if (event.target.id === "recipe") view.recipeOpen = event.target.open; }, true);
$("#logout").addEventListener("click", () => { if (confirm("¿Cerrar sesión?")) db.signOut(); });
window.addEventListener("hashchange", () => { render(); scrollTo(0, 0); });
// Al volver a la app, trae los cambios hechos desde otro teléfono (sin interrumpir si se está escribiendo).
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !$(".backdrop, .login") && !document.activeElement?.matches("input, select")) load();
});

load();
