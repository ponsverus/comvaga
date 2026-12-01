export const SERVICES_PAGE_SIZE = 6;

export function mapShowcaseServiceRow(row, { includeTotalCount = true } = {}) {
  return {
    id: row.id,
    business_id: row.business_id,
    professional_id: row.professional_id,
    name: row.name,
    duration_minutes: row.duration_minutes,
    price: row.price,
    offer_price: row.offer_price,
    effective_price: row.effective_price,
    is_active: row.is_active,
    ...(includeTotalCount && row.total_count !== undefined ? { total_count: row.total_count } : {}),
  };
}

export function flattenServicePages(pagesByProf) {
  const seen = new Set();
  const rows = [];

  Object.values(pagesByProf || {}).forEach((entry) => {
    Object.keys(entry?.pages || {})
      .map(Number)
      .sort((a, b) => a - b)
      .forEach((page) => {
        (entry.pages[page] || []).forEach((item) => {
          if (!item?.id || seen.has(item.id)) return;
          seen.add(item.id);
          rows.push(item);
        });
      });
  });

  return rows;
}

export function buildServicePagesByProfessional(rows, professionalIds, current = {}) {
  const next = {};
  const grouped = new Map();

  for (const row of rows || []) {
    if (!row?.professional_id) continue;
    if (!grouped.has(row.professional_id)) grouped.set(row.professional_id, []);
    grouped.get(row.professional_id).push(row);
  }

  for (const professionalId of professionalIds || []) {
    const previous = current[professionalId] || { pages: {}, totalCount: 0, version: 0 };
    const pageRows = grouped.get(professionalId) || [];
    next[professionalId] = {
      pages: {
        0: pageRows.map((row) => {
          const normalized = { ...row };
          delete normalized.total_count;
          return normalized;
        }),
      },
      totalCount: Number(pageRows[0]?.total_count || 0),
      loadingPage: null,
      version: previous.version + 1,
    };
  }

  return next;
}
