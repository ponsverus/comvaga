export const FIELD_LIMITS = Object.freeze({
  personName: 80,
  serviceName: 100,
  occupation: 80,
  businessName: 100,
  businessType: 80,
  street: 100,
  complement: 100,
  neighborhood: 100,
  city: 100,
  businessAbout: 150,
  businessAnnouncement: 30,
  seoTitle: 50,
  seoDescription: 130,
  reviewComment: 1000,
});

export function exceedsFieldLimit(value, limit) {
  return Array.from(value ?? '').length > limit;
}

export function limitFieldText(value, limit) {
  return Array.from(value).slice(0, limit).join('');
}

export function getBusinessTextLimitError(values) {
  const fields = [
    ['name', 'Nome do negócio', FIELD_LIMITS.businessName],
    ['business_type', 'Tipo de negócio', FIELD_LIMITS.businessType],
    ['street', 'Rua', FIELD_LIMITS.street],
    ['complement', 'Complemento', FIELD_LIMITS.complement],
    ['neighborhood', 'Bairro', FIELD_LIMITS.neighborhood],
    ['city', 'Cidade', FIELD_LIMITS.city],
  ];

  for (const [key, field, limit] of fields) {
    if (exceedsFieldLimit(values[key]?.trim(), limit)) return { field, limit };
  }

  return null;
}
