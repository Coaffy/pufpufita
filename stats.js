/* ---------- Estadísticas ---------- */
// Todo se calcula con los pedidos ya cargados y por fecha de entrega. No escribe nada en Supabase.
const statsView = { month: "all", measure: "amount", bar: null };
const MEASURES = {
  amount: { label: "Dinero", get: o => o.amount, format: n => money(n) },
  units: { label: "Galletas", get: o => o.units, format: n => plural(n, "galleta", "galletas") }
};
const MAX_WEEKS = 14;

const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const validDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso) && !isNaN(new Date(`${iso}T12:00:00`));
function monthLabel(key) {
  const text = new Date(`${key}-01T12:00:00`).toLocaleDateString("es-CL", { month: "long", year: "numeric" });
  return text[0].toUpperCase() + text.slice(1);
}

// Agrupa por semana (lunes a domingo); si el rango es muy largo, por mes. Incluye las semanas sin ventas.
function timeBuckets(orders) {
  const dates = orders.map(o => o.deliveryDate).filter(validDate).sort();
  if (!dates.length) return { unit: "semana", list: [] };
  const monday = iso => {
    const d = new Date(`${iso}T12:00:00`);
    d.setDate(d.getDate() - (d.getDay() + 6) % 7);
    return d;
  };
  const weeks = [];
  const last = isoDate(monday(dates.at(-1)));
  for (const d = monday(dates[0]); isoDate(d) <= last && weeks.length <= MAX_WEEKS; d.setDate(d.getDate() + 7)) {
    const end = new Date(d);
    end.setDate(end.getDate() + 6);
    weeks.push({ from: isoDate(d), to: isoDate(end), short: `${d.getDate()}/${d.getMonth() + 1}`, label: `${dateLabel(isoDate(d))} al ${dateLabel(isoDate(end))}` });
  }
  if (weeks.length <= MAX_WEEKS) return { unit: "semana", list: weeks };

  const months = [];
  const d = new Date(`${dates[0].slice(0, 7)}-01T12:00:00`);
  for (; isoDate(d).slice(0, 7) <= dates.at(-1).slice(0, 7); d.setMonth(d.getMonth() + 1)) {
    const key = isoDate(d).slice(0, 7);
    months.push({ from: `${key}-01`, to: `${key}-31`, short: d.toLocaleDateString("es-CL", { month: "short" }).replace(".", ""), label: monthLabel(key) });
  }
  return { unit: "mes", list: months.slice(-MAX_WEEKS) };
}

function salesChart(orders) {
  const { unit, list } = timeBuckets(orders);
  if (!list.length) return "";
  const measure = MEASURES[statsView.measure];
  const bars = list.map(b => {
    const inside = orders.filter(o => o.deliveryDate >= b.from && o.deliveryDate <= b.to);
    return { ...b, count: inside.length, value: sum(inside, measure.get) };
  });
  const max = Math.max(...bars.map(b => b.value));
  const best = bars.find(b => b.value === max);
  const selected = bars.find(b => b.from === statsView.bar) || best;
  const every = Math.ceil(bars.length / 7); // deja a lo más 7 fechas bajo el eje
  const undated = orders.filter(o => !validDate(o.deliveryDate)).length;

  return `
    <section class="card">
      <h2>Ventas por ${unit}</h2>
      <div class="chips">${Object.entries(MEASURES).map(([key, m]) => `<button class="chip" data-measure="${key}" aria-pressed="${key === statsView.measure}">${m.label}</button>`).join("")}</div>
      <p class="readout" aria-live="polite">
        <span class="muted">${selected.label}${selected === best && max > 0 && bars.length > 1 ? ` · ${unit === "mes" ? "mejor mes" : "mejor semana"}` : ""}</span>
        <b>${measure.format(selected.value)}</b>
        <span class="muted">${plural(selected.count, "pedido", "pedidos")}</span>
      </p>
      <div class="bars" style="grid-template-columns: repeat(${bars.length}, minmax(0, 1fr))">
        ${bars.map((b, i) => `
          <button class="bar" data-bar="${b.from}" aria-pressed="${b === selected}" aria-label="${esc(b.label)}: ${measure.format(b.value)}">
            <span class="bar-area"><i style="height: ${max ? b.value / max * 100 : 0}%"></i></span>
            <small>${i % every === 0 ? b.short : ""}</small>
          </button>`).join("")}
      </div>
      <small class="muted">Toca una barra para ver su detalle.${undated ? ` ${plural(undated, "pedido", "pedidos")} sin fecha no ${undated === 1 ? "aparece" : "aparecen"} aquí.` : ""}</small>
    </section>`;
}

function formatsCard(orders) {
  const withPacks = orders.filter(o => packUnits(o.packs) > 0);
  if (!withPacks.length) return "";
  const rows = FORMATS
    .map(f => ({ f, count: sum(withPacks, o => Number(o.packs[f]) || 0) }))
    .filter(r => r.count)
    .sort((a, b) => b.count - a.count);
  const max = rows[0].count;
  const old = orders.length - withPacks.length;
  return `
    <section class="card">
      <h2>Formatos más vendidos</h2>
      <ul class="ranking">${rows.map(({ f, count }) => `
        <li>
          <span class="order-row"><span>${f === 1 ? "Galleta suelta" : `Caja de ${f}`}</span><b>${f === 1 ? plural(count, "unidad", "unidades") : plural(count, "caja", "cajas")}</b></span>
          <span class="track"><i style="width: ${count / max * 100}%"></i></span>
          ${f === 1 ? "" : `<small class="muted">${plural(count * f, "galleta", "galletas")}</small>`}
        </li>`).join("")}</ul>
      ${old ? `<small class="muted">No incluye ${plural(old, "pedido antiguo", "pedidos antiguos")} sin formato registrado.</small>` : ""}
    </section>`;
}

function clientsCard(orders) {
  const clients = new Map();
  orders.forEach(o => {
    // "Tía Pauli" y "tia pauli " son la misma persona.
    const key = o.client.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
    const c = clients.get(key) || { name: o.client.trim(), count: 0, amount: 0 };
    c.count++;
    c.amount += o.amount;
    clients.set(key, c);
  });
  const top = [...clients.values()].sort((a, b) => b.amount - a.amount).slice(0, 5);
  const repeat = [...clients.values()].filter(c => c.count > 1).length;
  return `
    <section class="card">
      <h2>Mejores clientes</h2>
      <ul class="list">${top.map(c => `<li><span class="client">${esc(c.name)}<br><small class="muted">${plural(c.count, "pedido", "pedidos")}</small></span><b>${money(c.amount)}</b></li>`).join("")}</ul>
      <small class="muted">${plural(clients.size, "cliente", "clientes")} en total${repeat ? `, ${number(repeat)} ${repeat === 1 ? "compró" : "compraron"} más de una vez` : ""}.</small>
    </section>`;
}

// La inversión es una sola para toda la temporada, así que esto no se puede separar por mes.
function perCookieCard(price, units) {
  if (statsView.month !== "all" || !units || !state.investment) return "";
  const cost = state.investment / units;
  return `
    <section class="card">
      <h2>Cuánto deja cada galleta</h2>
      <ul class="list">
        <li><span>Se vende a (promedio)</span><b>${money(price)}</b></li>
        <li><span>Cuesta</span><b>${money(cost)}</b></li>
        <li><strong>Deja</strong><b>${money(price - cost)}</b></li>
      </ul>
      <small class="muted">Costo = inversión total de Cuentas dividida por las galletas vendidas.</small>
    </section>`;
}

function statisticsView() {
  if (!state.orders.length) return `<p class="empty">Cuando haya pedidos, aquí verás tus estadísticas.</p>`;
  const months = [...new Set(state.orders.map(o => o.deliveryDate).filter(validDate).map(d => d.slice(0, 7)))].sort().reverse();
  if (statsView.month !== "all" && !months.includes(statsView.month)) statsView.month = "all";
  const orders = state.orders.filter(o => statsView.month === "all" || o.deliveryDate.startsWith(statsView.month));

  const total = sum(orders, o => o.amount);
  const units = sum(orders, o => o.units);
  // El precio promedio solo usa pedidos con cantidad anotada; si no, saldría inflado.
  const counted = orders.filter(o => o.units > 0);
  const price = units ? sum(counted, o => o.amount) / units : 0;
  const tile = (label, value) => `<div class="card tile"><span class="muted">${label}</span><b>${value}</b></div>`;

  return `
    <select id="stats-month" class="select" aria-label="Período">
      <option value="all">Todos los meses</option>
      ${months.map(m => `<option value="${m}" ${m === statsView.month ? "selected" : ""}>${monthLabel(m)}</option>`).join("")}
    </select>
    <div class="tiles">
      ${tile("Vendido", money(total))}
      ${tile("Galletas", number(units))}
      ${tile("Pedidos", number(orders.length))}
      ${tile("Promedio por pedido", money(total / orders.length))}
    </div>
    ${salesChart(orders)}
    ${formatsCard(orders)}
    ${clientsCard(orders)}
    ${perCookieCard(price, units)}
    <p class="note">Cuenta todos los pedidos según su fecha de entrega, pagados o no.</p>`;
}
