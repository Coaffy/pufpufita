// Capa de datos (Supabase). Lee los registros antiguos sin modificarlos.
const config = window.PUFPU_CONFIG || {};
const cloud = config.supabaseUrl && config.supabaseAnonKey && window.supabase
  ? window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey) : null;

const FORMATS = [1, 4, 6, 12];
const DEFAULT_YIELD = 20;

class MigrationNeeded extends Error {}

function check({ data, error }) {
  if (!error) return data;
  // 42703 y PGRST204: la columna todavía no existe.
  if (error.code === "42703" || error.code === "PGRST204") throw new MigrationNeeded(error.message);
  throw new Error(error.message);
}
function newId(prefix) { return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`; }

// Un pedido antiguo no tiene estados propios: "Pagado" equivalía a terminado y
// "Pendiente" a por preparar. La fecha antigua pasa a ser la fecha de entrega.
function toOrder(row) {
  const wasPaid = String(row.status || "").toLowerCase() === "pagado";
  return {
    id: row.id,
    client: row.client || "Cliente",
    product: row.product || "",
    deliveryDate: row.deliveryDate || String(row.date || "").slice(0, 10),
    packs: row.packs || null,
    units: Number(row.units) || 0,
    amount: Number(row.amount) || 0,
    payMethod: row.payMethod || "",
    comment: row.comment || "",
    made: row.made ?? wasPaid,
    delivered: row.delivered ?? wasPaid,
    paid: row.paid ?? wasPaid,
    legacy: row.made == null || row.delivered == null || row.paid == null
  };
}

function toIngredient(row) {
  return { id: row.id, name: row.name || "Ingrediente", unit: row.unit || "g", perBatch: Number(row.recipeGrams) || 0, price: Number(row.price) || 0, category: row.category || "ingrediente" };
}

const db = {
  async hasSession() { return !!(await cloud.auth.getSession()).data.session; },
  async signIn(email, password) { check(await cloud.auth.signInWithPassword({ email, password })); },
  async signOut() { await cloud.auth.signOut(); location.reload(); },

  async load() {
    // Comprueba que supabase/migration.sql ya se haya ejecutado.
    const probes = await Promise.all([
      cloud.from("sales").select("deliveryDate,packs,payMethod,made,delivered,paid").limit(1),
      cloud.from("settings").select("yieldPerBatch,investment,prices").limit(1)
    ]);
    probes.forEach(check);

    const [settings, items, sales] = (await Promise.all([
      cloud.from("settings").select().eq("id", 1).maybeSingle(),
      cloud.from("items").select().order("created_at"),
      cloud.from("sales").select().order("created_at", { ascending: false })
    ])).map(check);

    const all = items.map(toIngredient);
    return {
      yieldPerBatch: Number(settings?.yieldPerBatch) || DEFAULT_YIELD,
      // Mientras no se anote una inversión, se usa lo que ya estaba registrado en el inventario.
      investment: settings?.investment != null ? Number(settings.investment) : all.reduce((sum, i) => sum + i.price, 0),
      investmentSaved: settings?.investment != null,
      prices: settings?.prices || {},
      ingredients: all.filter(i => i.category === "ingrediente"),
      orders: sales.map(toOrder)
    };
  },

  async saveSettings(changes) {
    const updated = check(await cloud.from("settings").update(changes).eq("id", 1).select());
    if (!updated.length) check(await cloud.from("settings").insert({ id: 1, cookiesPerBatch: 56, ...changes }));
  },

  async createOrder(order) {
    check(await cloud.from("sales").insert({
      ...order,
      id: newId("sale"),
      date: order.date,
      status: order.paid ? "Pagado" : "Pendiente",
      boxes: 0,
      boxId: ""
    }));
  },

  // Solo envía lo que cambió, para no pisar el resto del registro.
  async updateOrder(id, changes) {
    const row = "paid" in changes ? { ...changes, status: changes.paid ? "Pagado" : "Pendiente" } : changes;
    const updated = check(await cloud.from("sales").update(row).eq("id", id).select("id"));
    if (!updated.length) throw new Error("No se encontró el pedido");
  },

  async deleteOrder(id) { check(await cloud.from("sales").delete().eq("id", id)); },

  async createIngredient({ name, unit, perBatch }) {
    check(await cloud.from("items").insert({ id: newId("item"), category: "ingrediente", name, unit, recipeGrams: perBatch, stock: 0, price: 0, purchaseQty: 0, capacity: 0, size: "" }));
  },
  async updateIngredient(id, changes) { check(await cloud.from("items").update(changes).eq("id", id)); }
};
