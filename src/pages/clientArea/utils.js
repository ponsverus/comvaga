export const PAGE_SIZE = 50;
export const maskedPrivateValue = '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022';

export function formatDateBRFromISO(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = String(dateStr).split('-');
  if (!y || !m || !d) return String(dateStr);
  return `${d}.${m}.${y}`;
}

export const getEffectiveServicePrice = (e) => {
  const price = Number(e?.price ?? 0);
  const rawOfferPrice = e?.offer_price;
  const offerPrice = (rawOfferPrice == null || rawOfferPrice === '') ? 0 : Number(rawOfferPrice);
  const hasDiscount = Number.isFinite(offerPrice) && offerPrice > 0 && offerPrice < price;
  return hasDiscount ? offerPrice : price;
};

export const getAppointmentPrice = (a) => {
  const raw = a?.final_price;
  if (raw != null && raw !== '') {
    const frozen = Number(raw);
    if (Number.isFinite(frozen) && frozen >= 0) return frozen;
  }
  return getEffectiveServicePrice(a?.services);
};

export const mergeById = (current, incoming) => {
  const seen = new Set();
  return [...current, ...incoming].filter(item => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
};

export const getStatusColor = (status) => {
  switch (status) {
    case 'scheduled':                return 'bg-blue-500/20 border-blue-500/50 text-blue-400';
    case 'completed':                return 'bg-green-500/20 border-green-500/50 text-green-400';
    case 'canceled_by_client':
    case 'canceled_by_professional': return 'bg-red-500/20 border-red-500/50 text-red-400';
    default:                         return 'bg-gray-500/20 border-gray-500/50 text-gray-400';
  }
};

export const getStatusText = (status) => ({
  scheduled:                'AGENDADO',
  completed:                'CONCLUÍDO',
  canceled_by_client:       'CANCELADO',
  canceled_by_professional: 'CANCELADO',
}[status] || String(status || '').toUpperCase());

export const sortByDateThenTimeDesc = (list) =>
  [...(list || [])].sort((a, b) => {
    const da = String(a?.date || '');
    const db = String(b?.date || '');
    if (da !== db) return db.localeCompare(da);
    return String(b?.start_time_label || '00:00').localeCompare(String(a?.start_time_label || '00:00'));
  });
