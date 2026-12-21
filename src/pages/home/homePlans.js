import { formatMoneyBR } from '../../shared/lib/money.js';

export const HOME_PLANS = [
  {
    code: 'essential',
    name: 'Essencial',
    capacity: '1 profissional',
    priceCents: 6999,
    oldPriceCents: null,
    badge: null,
  },
  {
    code: 'professional',
    name: 'Profissional',
    capacity: 'Até 3 profissionais',
    priceCents: 6999,
    oldPriceCents: 9999,
    badge: 'Oferta',
  },
  {
    code: 'premium',
    name: 'Premium',
    capacity: 'Profissionais ilimitados',
    priceCents: 14999,
    oldPriceCents: null,
    badge: null,
  },
];

export function formatHomePlanPrice(priceCents) {
  return `R$ ${formatMoneyBR(priceCents / 100)}`;
}
