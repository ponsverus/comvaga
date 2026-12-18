import DatePicker from './DatePicker';
import ScrollableCardsRow from './ScrollableCardsRow';
import { formatMoneyBR } from '../../../shared/lib/money';

function formatCurrency(value) {
  return `R$ ${formatMoneyBR(value)}`;
}

function MetricCard({ label, value, tone = 'text-white', subtle }) {
  return (
    <div className="bg-dark-200 border border-gray-800 rounded-custom p-4">
      <div className="text-xs text-gray-500 mb-1 uppercase">{label}</div>
      <div className={`text-xl font-normal ${tone}`}>{value}</div>
      {subtle ? <div className="text-xs text-gray-500 mt-1">{subtle}</div> : null}
    </div>
  );
}

function ProfessionalInfoPill({ label, value, tone = 'text-white', border = 'border-gray-700', bg = 'bg-dark-200/60' }) {
  return (
    <div className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full border ${border} ${bg} px-2 py-1.5`}>
      <span className="whitespace-nowrap text-sm text-gray-500 uppercase tracking-wide">{label}</span>
      <span className={`whitespace-nowrap text-sm font-normal ${tone}`}>{value}</span>
    </div>
  );
}

export default function ProjectedRevenue({
  isOwner,
  date,
  maxDate,
  onDateChange,
  today,
  failed,
  projectedRevenueMetrics,
  projectedRevenueMetricsLoading,
}) {
  const unavailable = failed ? '—' : '...';
  const data = projectedRevenueMetrics?.projected_revenue_metrics || {};
  const porProfessional = Array.isArray(data?.by_professional) ? data.by_professional : [];

  return (
    <div className="bg-dark-200 border border-gray-800 rounded-custom p-5">
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3 mb-4">
        <div>
          <h3 className="text-lg font-normal uppercase">Receita projetada</h3>
        </div>
        <DatePicker value={date} onChange={onDateChange} todayISO={today} minDateISO={today} maxDateISO={maxDate} />
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 items-start">
        <MetricCard
          label="Receita projetada"
          tone="text-primary"
          value={(projectedRevenueMetricsLoading || failed) ? unavailable : formatCurrency(data?.projected_revenue)}
        />
        <MetricCard
          label="Agendamentos previstos"
          value={(projectedRevenueMetricsLoading || failed) ? unavailable : Number(data?.total_appointments || 0)}
        />
        <MetricCard
          label="Ticket médio previsto"
          tone="text-green-400"
          value={(projectedRevenueMetricsLoading || failed) ? unavailable : formatCurrency(data?.average_ticket)}
        />
      </div>

      {isOwner && porProfessional.length > 0 ? (
        <div className="mt-4">
          <ScrollableCardsRow
            items={porProfessional}
            keyExtractor={(item) => String(item?.professional_id || item?.name)}
            cardClassName="bg-dark-100 border border-gray-800 rounded-custom p-4"
            renderItem={(item) => (
              <>
                <div className="uppercase text-xs text-gray-500 mb-1">Profissional</div>
                <div className="font-normal text-white uppercase">{String(item?.name || 'Profissional')}</div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <ProfessionalInfoPill value={formatCurrency(item?.projected_revenue)} tone="text-primary" border="border-primary/30" bg="bg-primary/10" />
                  <ProfessionalInfoPill label="Agendam." value={Number(item?.total_appointments || 0)} />
                </div>
              </>
            )}
          />
        </div>
      ) : null}
    </div>
  );
}
