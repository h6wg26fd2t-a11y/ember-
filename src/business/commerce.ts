export type SalesOrder = {
  orderId: string;
  date: string;
  total: number;
  currency: string;
  product?: string;
  cost?: number;
  expenses?: number;
};

export type CsvIssue = { row: number; field: string; message: string };
export type CsvPreview = { rows: SalesOrder[]; issues: CsvIssue[]; duplicates: string[] };

const aliases: Record<string, string[]> = {
  orderId: ["order_id", "orderid", "id", "order"],
  date: ["date", "created_at", "order_date"],
  total: ["total", "amount", "revenue", "order_total"],
  currency: ["currency", "currency_code"],
  product: ["product", "product_name", "item"],
  cost: ["cost", "cogs", "product_cost", "cost_of_goods"],
  expenses: ["expenses", "expense", "operating_expenses", "overhead"],
};

function detectCsvDelimiter(header: string): string {
  const candidates = [",", ";", "\t"];
  const counts = candidates.map((delimiter) => {
    let count = 0;
    let quoted = false;
    for (let i = 0; i < header.length; i++) {
      if (header[i] === '"') {
        if (quoted && header[i + 1] === '"') i++;
        else quoted = !quoted;
      } else if (header[i] === delimiter && !quoted) count++;
    }
    return count;
  });
  const best = Math.max(...counts);
  return best > 0 ? candidates[counts.indexOf(best)] : ",";
}

function splitCsvLine(line: string, delimiter = ","): string[] {
  const values: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      values.push(value.trim()); value = "";
    } else value += char;
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  values.push(value.trim());
  return values;
}

function parseSalesAmount(value: string): number {
  let normalized = value.replace(/[€$£ \t\r\n\u00a0]/g, "").replace(/[^0-9.,+-]/g, "");
  if (!normalized) return Number.NaN;
  const comma = normalized.lastIndexOf(",");
  const dot = normalized.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? "," : ".";
    const thousands = decimal === "," ? /\./g : /,/g;
    normalized = normalized.replace(thousands, "").replace(decimal, ".");
  } else if (comma >= 0 || dot >= 0) {
    const separator = comma >= 0 ? "," : ".";
    const parts = normalized.split(separator);
    if (parts.length > 2) normalized = parts.join("");
    else if (parts[1]?.length === 3) normalized = parts.join("");
    else normalized = parts.join(".");
  }
  return Number(normalized);
}

function parseDate(value: string): string | null {
  const date = new Date(value);
  return value.trim() && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function parseCsvRecords(csv: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (char === '"') {
      if (quoted && csv[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      record.push(field.trim()); field = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      record.push(field.trim()); field = "";
      if (record.some((value) => value.length > 0)) records.push(record);
      record = [];
      if (char === "\r" && csv[i + 1] === "\n") i++;
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  record.push(field.trim());
  if (record.some((value) => value.length > 0)) records.push(record);
  return records;
}

export function previewSalesCsv(csv: string): CsvPreview {
  if (typeof csv !== "string" || csv.length > 5_000_000) {
    throw new Error("CSV is missing or exceeds the 5 MB limit.");
  }
  const normalized = csv.replace(/^\uFEFF/, "");
  const firstLine = normalized.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = detectCsvDelimiter(firstLine);
  const records = parseCsvRecords(normalized, delimiter);
  if (records.length < 2) throw new Error("CSV must contain a header and at least one order.");
  const headers = records[0].map((h) => h.toLowerCase().replace(/[\s-]+/g, "_"));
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
  for (let i = 1; i < records.length; i++) {
    const cells = records[i];
    const get = (field: string) => indexes[field] >= 0 ? (cells[indexes[field]] ?? "").trim() : "";
    const orderId = get("orderId");
    const date = parseDate(get("date"));
    const total = parseSalesAmount(get("total"));
    const currency = (get("currency") || "EUR").toUpperCase();
    const cost = get("cost") ? parseSalesAmount(get("cost")) : undefined;
    const expenses = get("expenses") ? parseSalesAmount(get("expenses")) : undefined;
    let invalid = false;
    if (!orderId) { issues.push({ row: i + 1, field: "orderId", message: "Order ID is required." }); invalid = true; }
    if (!date) { issues.push({ row: i + 1, field: "date", message: "Date is invalid." }); invalid = true; }
    if (!get("total") || !Number.isFinite(total) || total < 0) { issues.push({ row: i + 1, field: "total", message: "Total must be a non-negative number." }); invalid = true; }
    if (!/^[A-Z]{3}$/.test(currency)) { issues.push({ row: i + 1, field: "currency", message: "Currency must be a 3-letter code." }); invalid = true; }
    if (cost !== undefined && (!Number.isFinite(cost) || cost < 0)) { issues.push({ row: i + 1, field: "cost", message: "Cost must be a non-negative number." }); invalid = true; }
    if (expenses !== undefined && (!Number.isFinite(expenses) || expenses < 0)) { issues.push({ row: i + 1, field: "expenses", message: "Expenses must be a non-negative number." }); invalid = true; }
    if (invalid) continue;
    if (seen.has(orderId)) { duplicates.push(orderId); continue; }
    seen.add(orderId);
    rows.push({ orderId, date: date!, total, currency, ...(get("product") ? { product: get("product") } : {}), ...(cost !== undefined ? { cost } : {}), ...(expenses !== undefined ? { expenses } : {}) });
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
  const dated = orders
    .map((order) => ({ ...order, stamp: Date.parse(order.date) }))
    .filter((order) => Number.isFinite(order.stamp))
    .sort((a, b) => a.stamp - b.stamp);
  const actions: WeeklyAction[] = [];
  const day = 86_400_000;

  if (dated.length >= 2) {
    const latestDay = Math.floor(dated[dated.length - 1].stamp / day) * day;
    const currentStart = latestDay - 6 * day;
    const previousStart = currentStart - 7 * day;
    const sum = (from: number, to: number) => dated
      .filter((order) => order.stamp >= from && order.stamp < to)
      .reduce((total, order) => total + order.total, 0);
    const current = sum(currentStart, latestDay + day);
    const previous = sum(previousStart, currentStart);
    if (previous > 0) {
      const change = ((current - previous) / previous) * 100;
      actions.push({
        id: "weekly-trend",
        title: change < -10 ? "Investiga a quebra de receita" : change > 10 ? "Aproveita a aceleração das vendas" : "Mantém a monitorização semanal",
        evidence: `Últimos 7 dias: ${current.toFixed(2)} ${metrics.currency}; 7 dias anteriores: ${previous.toFixed(2)} ${metrics.currency} (${change >= 0 ? "+" : ""}${change.toFixed(1)}%).`,
        recommendation: change < -10
          ? "Verifica tráfego, conversão, stock e campanhas antes de aumentar o orçamento."
          : change > 10
            ? "Confirma stock e margem dos produtos mais vendidos antes de escalar campanhas."
            : "Compara semanas equivalentes e acompanha conversão e margem antes de alterar campanhas.",
        confidence: "medium",
      });
    }
  }

  const productTotals = new Map<string, number>();
  for (const order of orders) {
    if (order.product && order.product !== "Sem produto") {
      productTotals.set(order.product, (productTotals.get(order.product) ?? 0) + order.total);
    }
  }
  const rankedProducts = [...productTotals.entries()].sort((a, b) => b[1] - a[1]);
  const best = rankedProducts[0];
  if (best) {
    const share = metrics.revenue > 0 ? (best[1] / metrics.revenue) * 100 : 0;
    actions.push({
      id: "product-concentration",
      title: share >= 60 ? "Reduz a dependência do produto líder" : "Aprofunda a oportunidade do produto líder",
      evidence: `${best[0]} gerou ${best[1].toFixed(2)} ${metrics.currency}, ${share.toFixed(1)}% da receita importada.`,
      recommendation: share >= 60
        ? "Valida stock e margem e testa produtos complementares para reduzir a dependência de um único artigo."
        : "Analisa margem, stock e conversão deste produto antes de o destacar em campanhas ou bundles.",
      confidence: "medium",
    });
  }

  const productRows = orders.filter((order) => order.product && order.product !== "Sem produto").length;
  if (metrics.averageOrderValue > 0 && orders.length >= 3) {
    const productCoverage = (productRows / orders.length) * 100;
    actions.push({
      id: "basket-value",
      title: "Testa uma melhoria do valor médio da encomenda",
      evidence: `Valor médio atual: ${metrics.averageOrderValue.toFixed(2)} ${metrics.currency}; produtos identificados em ${productCoverage.toFixed(0)}% das encomendas.`,
      recommendation: "Testa um bundle ou um complemento relevante e compara o valor médio e a conversão; não assumes que uma subida do ticket compensa uma queda de conversão.",
      confidence: productCoverage >= 80 ? "medium" : "low",
    });
  }

  if (actions.length === 0) {
    actions.push({
      id: "baseline",
      title: "Cria uma linha de base de desempenho",
      evidence: `${metrics.orders} encomendas e ${metrics.revenue.toFixed(2)} ${metrics.currency} na amostra importada.`,
      recommendation: "Importa períodos completos e compara semanas equivalentes para detetar tendências com mais confiança.",
      confidence: "high",
    });
  }

  return actions.slice(0, 3);
}


/** EMBER's proposed platform fee. Accounting estimate only; it does not collect or transfer money. */
export const EMBER_COMMISSION_RATE = 0.03;

export function calculateEmberCommission(revenue: number, currency = "EUR") {
  if (!Number.isFinite(revenue) || revenue < 0) {
    throw new Error("Revenue must be a finite non-negative amount.");
  }
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be a 3-letter code.");
  const eligibleRevenue = Math.round(revenue * 100) / 100;
  return {
    rate: EMBER_COMMISSION_RATE,
    eligibleRevenue,
    commission: Math.round(eligibleRevenue * EMBER_COMMISSION_RATE * 100) / 100,
    currency,
  };
}


export type BusinessAICommerceContext = {
  dataSource: "csv" | "none";
  currency: string;
  hasMixedCurrencies: boolean;
  revenue: number | null;
  orders: number;
  averageOrderValue: number | null;
  periodStart: string | null;
  periodEnd: string | null;
  monthlyTrend: Array<{ month: string; revenue: number; orders: number }>;
  topProducts: Array<{ name: string; revenue: number; orders: number }>;
  websiteOrders: { total: number; byStatus: Record<string, number> };
  grossProfit: number | null;
  grossMargin: number | null;
  operatingExpenses: number | null;
  netProfit: number | null;
  netMargin: number | null;
  costCoverage: number;
  expenseCoverage: number;
  dataWarnings: string[];
};

/** Build a privacy-safe, evidence-based summary for EMBER AI; never combines currencies. */
export function buildBusinessAICommerceContext(
  sales: SalesOrder[],
  websiteOrderStatuses: string[] = []
): BusinessAICommerceContext {
  const currencies = [...new Set(sales.map((row) => (row.currency || "EUR").toUpperCase()))];
  const hasMixedCurrencies = currencies.length > 1;
  const currency = hasMixedCurrencies ? "MIXED" : currencies[0] ?? "EUR";
  const dated = sales
    .map((row) => ({ ...row, timestamp: Date.parse(row.date) }))
    .filter((row) => Number.isFinite(row.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);
  const monthly = new Map<string, { revenue: number; orderIds: Set<string> }>();
  const products = new Map<string, { revenue: number; orderIds: Set<string> }>();

  if (!hasMixedCurrencies) {
    for (const row of sales) {
      const month = row.date.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(month)) {
        const bucket = monthly.get(month) ?? { revenue: 0, orderIds: new Set<string>() };
        bucket.revenue += row.total;
        bucket.orderIds.add(row.orderId);
        monthly.set(month, bucket);
      }
      const product = row.product?.trim();
      if (product && product !== "Sem produto") {
        const bucket = products.get(product) ?? { revenue: 0, orderIds: new Set<string>() };
        bucket.revenue += row.total;
        bucket.orderIds.add(row.orderId);
        products.set(product, bucket);
      }
    }
  }

  const orderCount = new Set(sales.map((row) => row.orderId)).size;
  const revenue = hasMixedCurrencies ? null : Math.round(sales.reduce((sum, row) => sum + row.total, 0) * 100) / 100;
  const costRows = sales.filter((row) => Number.isFinite(row.cost));
  const expenseRows = sales.filter((row) => Number.isFinite(row.expenses));
  const costCoverage = sales.length ? costRows.length / sales.length : 0;
  const expenseCoverage = sales.length ? expenseRows.length / sales.length : 0;
  const grossProfit = !hasMixedCurrencies && sales.length > 0 && costRows.length === sales.length
    ? Math.round((sales.reduce((sum, row) => sum + row.total - (row.cost || 0), 0)) * 100) / 100 : null;
  const operatingExpenses = !hasMixedCurrencies && sales.length > 0 && expenseRows.length === sales.length
    ? Math.round(expenseRows.reduce((sum, row) => sum + (row.expenses || 0), 0) * 100) / 100 : null;
  const netProfit = grossProfit !== null && operatingExpenses !== null ? Math.round((grossProfit - operatingExpenses) * 100) / 100 : null;
  const websiteOrderCounts: Record<string, number> = {
    pending: 0, confirmed: 0, processing: 0, shipped: 0, completed: 0, cancelled: 0,
  };
  for (const status of websiteOrderStatuses) {
    if (Object.prototype.hasOwnProperty.call(websiteOrderCounts, status)) websiteOrderCounts[status]++;
  }
  const dataWarnings: string[] = [];
  if (!sales.length) dataWarnings.push("Não existem vendas CSV importadas; não tirar conclusões de receita.");
  if (hasMixedCurrencies) dataWarnings.push("Existem várias moedas; não somar nem comparar valores monetários entre moedas.");
  if (sales.length && costRows.length !== sales.length) dataWarnings.push("Os custos por encomenda estão ausentes ou incompletos; não calcular lucro nem margem bruta.");
  if (sales.length && expenseRows.length !== sales.length) dataWarnings.push("As despesas por encomenda estão ausentes ou incompletas; não calcular lucro líquido.");
  if (sales.length && sales.filter((row) => !row.product || row.product === "Sem produto").length / sales.length > 0.2) {
    dataWarnings.push("Mais de 20% das linhas não identificam produto; análise por produto é incompleta.");
  }
  if (websiteOrderStatuses.length) {
    dataWarnings.push("As encomendas do website são pedidos submetidos no site; o estado não confirma pagamento.");
  }

  return {
    dataSource: sales.length ? "csv" : "none",
    currency,
    hasMixedCurrencies,
    revenue,
    orders: orderCount,
    averageOrderValue: revenue !== null && orderCount ? Math.round((revenue / orderCount) * 100) / 100 : null,
    periodStart: dated[0]?.date.slice(0, 10) ?? null,
    periodEnd: dated[dated.length - 1]?.date.slice(0, 10) ?? null,
    monthlyTrend: hasMixedCurrencies ? [] : [...monthly.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([month, value]) => ({ month, revenue: Math.round(value.revenue * 100) / 100, orders: value.orderIds.size })),
    topProducts: hasMixedCurrencies ? [] : [...products.entries()]
      .sort((a, b) => b[1].revenue - a[1].revenue)
      .slice(0, 5)
      .map(([name, value]) => ({ name, revenue: Math.round(value.revenue * 100) / 100, orders: value.orderIds.size })),
    websiteOrders: { total: websiteOrderStatuses.length, byStatus: websiteOrderCounts },
    grossProfit,
    grossMargin: grossProfit !== null && revenue !== null && revenue > 0 ? Math.round((grossProfit / revenue) * 10000) / 100 : null,
    operatingExpenses,
    netProfit,
    netMargin: netProfit !== null && revenue !== null && revenue > 0 ? Math.round((netProfit / revenue) * 10000) / 100 : null,
    costCoverage,
    expenseCoverage,
    dataWarnings,
  };
}
