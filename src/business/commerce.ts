export type SalesOrder = {
  orderId: string;
  date: string;
  total: number;
  currency: string;
  product?: string;
};

export type CsvIssue = { row: number; field: string; message: string };
export type CsvPreview = { rows: SalesOrder[]; issues: CsvIssue[]; duplicates: string[] };

const aliases: Record<string, string[]> = {
  orderId: ["order_id", "orderid", "id", "order"],
  date: ["date", "created_at", "order_date"],
  total: ["total", "amount", "revenue", "order_total"],
  currency: ["currency", "currency_code"],
  product: ["product", "product_name", "item"],
};

function splitCsvLine(line: string): string[] {
  const values: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (char === "," && !quoted) {
      values.push(value.trim()); value = "";
    } else value += char;
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  values.push(value.trim());
  return values;
}

function parseDate(value: string): string | null {
  const date = new Date(value);
  return value.trim() && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function previewSalesCsv(csv: string): CsvPreview {
  if (typeof csv !== "string" || csv.length > 5_000_000) {
    throw new Error("CSV is missing or exceeds the 5 MB limit.");
  }
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error("CSV must contain a header and at least one order.");
  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[\s-]+/g, "_"));
  const indexes: Record<string, number> = {};
  for (const [field, names] of Object.entries(aliases)) {
    indexes[field] = headers.findIndex((h) => names.includes(h));
  }
  for (const required of ["orderId", "date", "total"]) {
    if (indexes[required] < 0) throw new Error(`CSV is missing the required ${required} column.`);
  }

  const rows: SalesOrder[] = [];
  const issues: CsvIssue[] = [];
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    let cells: string[];
    try { cells = splitCsvLine(lines[i]); }
    catch (error) {
      issues.push({ row: i + 1, field: "row", message: error instanceof Error ? error.message : "Invalid CSV row." });
      continue;
    }
    const get = (field: string) => indexes[field] >= 0 ? (cells[indexes[field]] ?? "").trim() : "";
    const orderId = get("orderId");
    const date = parseDate(get("date"));
    const rawTotal = get("total").replace(/[€$£\s]/g, "").replace(",", ".");
    const total = Number(rawTotal);
    const currency = (get("currency") || "EUR").toUpperCase();
    let invalid = false;
    if (!orderId) { issues.push({ row: i + 1, field: "orderId", message: "Order ID is required." }); invalid = true; }
    if (!date) { issues.push({ row: i + 1, field: "date", message: "Date is invalid." }); invalid = true; }
    if (!rawTotal || !Number.isFinite(total) || total < 0) { issues.push({ row: i + 1, field: "total", message: "Total must be a non-negative number." }); invalid = true; }
    if (!/^[A-Z]{3}$/.test(currency)) { issues.push({ row: i + 1, field: "currency", message: "Currency must be a 3-letter code." }); invalid = true; }
    if (invalid) continue;
    if (seen.has(orderId)) { duplicates.push(orderId); continue; }
    seen.add(orderId);
    rows.push({ orderId, date: date!, total, currency, ...(get("product") ? { product: get("product") } : {}) });
  }
  return { rows, issues, duplicates };
}

export function calculateCommerceMetrics(orders: SalesOrder[]) {
  const currencies = [...new Set(orders.map((order) => order.currency))];
  if (currencies.length > 1) throw new Error("Cannot aggregate orders with different currencies.");
  const revenue = orders.reduce((sum, order) => sum + order.total, 0);
  return {
    currency: currencies[0] ?? "EUR",
    revenue: Math.round(revenue * 100) / 100,
    orders: orders.length,
    averageOrderValue: orders.length ? Math.round((revenue / orders.length) * 100) / 100 : 0,
  };
}

export type WeeklyAction = { id: string; title: string; evidence: string; recommendation: string; confidence: "low" | "medium" | "high" };

export function generateWeeklyActions(orders: SalesOrder[]): WeeklyAction[] {
  if (orders.length === 0) return [{
    id: "import-sales", title: "Importa os dados de vendas",
    evidence: "Ainda não existem encomendas importadas.",
    recommendation: "Importa um CSV de encomendas para a EMBER poder analisar o negócio.",
    confidence: "high",
  }];
  const metrics = calculateCommerceMetrics(orders);
  const actions: WeeklyAction[] = [{
    id: "baseline", title: "Define uma meta semanal de vendas",
    evidence: `${metrics.orders} encomendas e ${metrics.revenue.toFixed(2)} ${metrics.currency} de receita nos dados importados.`,
    recommendation: "Compara esta base com a próxima semana antes de aumentar o investimento em marketing.",
    confidence: "high",
  }];
  const productTotals = new Map<string, number>();
  for (const order of orders) if (order.product) productTotals.set(order.product, (productTotals.get(order.product) ?? 0) + order.total);
  const best = [...productTotals.entries()].sort((a, b) => b[1] - a[1])[0];
  if (best) actions.push({
    id: "top-product", title: "Analisa o produto com maior receita",
    evidence: `${best[0]} representa ${best[1].toFixed(2)} ${metrics.currency} nos registos importados.`,
    recommendation: "Confirma margem, stock e taxa de conversão antes de promover mais este produto.",
    confidence: "medium",
  });
  const dated = orders.filter((o) => Number.isFinite(Date.parse(o.date)));
  if (dated.length >= 2) {
    const latest = Math.max(...dated.map((o) => Date.parse(o.date)));
    const oldest = Math.min(...dated.map((o) => Date.parse(o.date)));
    actions.push({
      id: "coverage", title: "Verifica a cobertura temporal",
      evidence: `Os dados abrangem ${Math.ceil((latest - oldest) / 86_400_000) + 1} dias.`,
      recommendation: "Importa um período completo e compara semanas equivalentes para evitar conclusões precipitadas.",
      confidence: "medium",
    });
  }
  return actions.slice(0, 3);
}
