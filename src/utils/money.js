export function formatMoneyBR(value) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) return '0,00';
  return number.toFixed(2).replace('.', ',');
}

export function getEffectiveServicePrice(service) {
  const suppliedPrice = service?.effective_price;
  if (suppliedPrice != null && suppliedPrice !== '') {
    const effectivePrice = Number(suppliedPrice);
    if (Number.isFinite(effectivePrice)) return effectivePrice;
  }
  const price = Number(service?.price ?? 0);
  const offerPrice = Number(service?.offer_price ?? 0);
  return Number.isFinite(offerPrice) && offerPrice > 0 && offerPrice < price ? offerPrice : price;
}

export function getAppointmentPrice(appointment) {
  const savedPrice = appointment?.final_price;
  if (savedPrice != null && savedPrice !== '') {
    const price = Number(savedPrice);
    if (Number.isFinite(price) && price >= 0) return price;
  }
  return getEffectiveServicePrice(appointment?.services);
}
