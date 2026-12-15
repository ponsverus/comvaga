import { CalendarIcon, TrendingUpIcon, UsersIcon } from '../../../shared/ui/icons';
import { formatMoneyBR } from '../../../shared/lib/money';
import { DashboardTopCard, InfoPill, RevenueTrendBadge, TrendBadge } from './DashboardTopCards';

function formatCurrency(value) {
  return `R$ ${formatMoneyBR(value)}`;
}

export default function DashboardSummaryCards({ metricsTopCards, metricsTopCardsLoading, sectionTitle }) {
  const topRevenue = metricsTopCards?.revenue_today || {};
  const topAppointments = metricsTopCards?.appointments_today || {};
  const topProfessionals = metricsTopCards?.professionals || {};
  const topServices = metricsTopCards?.services || {};
  const topCardsReady = !!metricsTopCards;

  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8 items-start">
      <DashboardTopCard
        highlight
        icon={<span className="font-condensed text-green-400 font-normal text-3xl leading-none">$</span>}
        label="Faturamento"
        value={metricsTopCardsLoading ? '...' : topCardsReady ? formatCurrency(topRevenue.amount) : '--'}
      >
        {topCardsReady ? (
          <RevenueTrendBadge data={topRevenue} />
        ) : null}
      </DashboardTopCard>

      <DashboardTopCard
        icon={<CalendarIcon className="w-8 h-8 text-blue-400" />}
        label="Agendamentos"
        value={metricsTopCardsLoading ? '...' : topCardsReady ? Number(topAppointments.total || 0) : '--'}
      >
        {topCardsReady ? (
          <TrendBadge data={topAppointments} />
        ) : null}
      </DashboardTopCard>

      <DashboardTopCard
        icon={<UsersIcon className="w-8 h-8 text-purple-400" />}
        label="Profissionais"
        value={metricsTopCardsLoading ? '...' : topCardsReady ? Number(topProfessionals.total || 0) : '--'}
      >
        {topCardsReady ? (
          <InfoPill label="Ativos" value={Number(topProfessionals.active || 0)} />
        ) : null}
      </DashboardTopCard>

      <DashboardTopCard
        icon={<TrendingUpIcon className="w-8 h-8 text-primary" />}
        label={sectionTitle || 'Atendimentos'}
        value={metricsTopCardsLoading ? '...' : topCardsReady ? Number(topServices.total || 0) : '--'}
      >
        {topCardsReady ? (
          <InfoPill label="Média" value={formatCurrency(topServices.average_price)} />
        ) : null}
      </DashboardTopCard>
    </div>
  );
}
