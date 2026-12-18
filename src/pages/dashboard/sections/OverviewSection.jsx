import DatePicker from '../components/DatePicker';
import MonthSelect from '../components/MonthSelect';
import DaySchedule from '../components/DaySchedule';
import ProjectedRevenue from '../components/ProjectedRevenue';
import ScrollableCardsRow from '../components/ScrollableCardsRow';
import { getAppointmentStartTime } from '../rules/appointmentRules';
import { formatMoneyBR } from '../../../shared/lib/money';

function PeriodRevenueBadge({ value }) {
  if (value === null || value === undefined) return null;
  const number = Number(value || 0);
  const tone = number > 0
    ? 'border-green-400/30 bg-green-400/10 text-green-400'
    : number < 0
      ? 'border-red-400/30 bg-red-400/10 text-red-400'
      : 'border-gray-700 bg-transparent text-gray-400';
  const text = `${number > 0 ? '+' : ''}${number.toFixed(1)}%`;

  return (
    <div className={`absolute right-3 top-3 inline-flex items-center rounded-full border px-2.5 py-1 text-xs ${tone}`}>
      {text}
    </div>
  );
}

function PeriodProfessionalsScroller({ items }) {
  return (
    <div className="mt-3">
      <ScrollableCardsRow
        items={items}
        keyExtractor={([name]) => String(name)}
        cardClassName="relative bg-dark-200 border border-gray-800 rounded-custom p-4 pr-24"
        renderItem={([name, price, completed, percentageChange]) => (
          <>
            <PeriodRevenueBadge value={percentageChange} />
            <div className="uppercase text-xs text-gray-500 mb-1">Profissional</div>
            <div className="font-normal text-white uppercase">{String(name || '—')}</div>
            <div className="text-primary font-normal mt-1">R$ {formatMoneyBR(price)}</div>
            <div className="uppercase mt-2 inline-flex items-center rounded-full border border-gray-700 bg-transparent px-3 py-1 text-xs text-gray-500">{Number(completed || 0)} Concluídos</div>
          </>
        )}
      />
    </div>
  );
}

function ProfessionalRevenueCard({ name, price }) {
  return (
    <>
      <div className="uppercase text-xs text-gray-500 mb-1">Profissional</div>
      <div className="font-normal text-white uppercase">{String(name || '—')}</div>
      <div className="text-primary font-normal mt-1">R$ {formatMoneyBR(price)}</div>
    </>
  );
}

export default function OverviewSection({
  todayMetrics,
  nextAppointment,
  isOwner,
  todayProfessionalRevenue,
  revenueByDate,
  setRevenueByDate,
  today,
  dailyMetricsLoading,
  metricsDay,
  filteredProfessionalRevenue,
  revenueByMonth,
  setRevenueByMonth,
  periodMetrics,
  periodMetricsLoading,
  periodProfessionalRevenue,
  projectionDate,
  projectionMaxDate,
  setProjectionDate,
  projectionFailed,
  dayScheduleMetrics,
  dayScheduleMetricsLoading,
  projectedRevenueMetrics,
  projectedRevenueMetricsLoading,
  counterSingular,
}) {
  const monthlyPartnerPercentageChange = !isOwner && periodProfessionalRevenue.length > 0
    ? periodProfessionalRevenue[0]?.[3]
    : null;

  return (
    <>
    <h2 className="sr-only">Geral</h2>
    <div className="space-y-6">
      <div className="grid md:grid-cols-3 gap-4 items-start">
        <div className="relative bg-dark-200 border border-gray-800 rounded-custom p-5"><div className="uppercase text-xs text-gray-500 mb-2">Cancelamentos hoje</div><div className="absolute right-4 top-4 inline-flex items-center rounded-full border border-red-400/30 bg-red-400/10 px-3 py-1 text-xs text-red-400">{Number(todayMetrics?.today?.cancellation_rate || 0).toFixed(1)}%</div><div className="text-3xl font-normal text-white">{Number(todayMetrics?.today?.canceled || 0)}</div></div>
        <div className="bg-dark-200 border border-gray-800 rounded-custom p-5"><div className="uppercase text-xs text-gray-500 mb-2">Concluídos hoje</div><div className="text-3xl font-normal text-white">{Number(todayMetrics?.today?.completed || 0)}</div><div className="mt-2 inline-flex items-center rounded-full border border-gray-700 bg-transparent px-3 py-1 text-xs"><span className="uppercase text-gray-500">Ticket médio</span><span className="ml-1.5 text-primary">R$ {formatMoneyBR(todayMetrics?.today?.average_ticket)}</span></div></div>
        <div className="bg-dark-200 border border-gray-800 rounded-custom p-5"><div className="uppercase text-xs text-gray-500 mb-2">Próximo agendamento</div>{nextAppointment ? (<><div className="text-3xl font-normal text-primary">{getAppointmentStartTime(nextAppointment)}</div><div className="text-sm text-gray-300 mt-1 uppercase">{nextAppointment.client?.name || '—'} • {nextAppointment.professionals?.name}</div><div className="text-xs text-gray-500 mt-1">{nextAppointment.services?.name}</div></>) : <div className="text-sm text-gray-500">:(</div>}</div>
      </div>
      {isOwner && todayProfessionalRevenue.length > 0 && (
        <ScrollableCardsRow
          items={todayProfessionalRevenue}
          keyExtractor={([name]) => String(name)}
          cardClassName="bg-dark-200 border border-gray-800 rounded-custom p-5"
          renderItem={([name, price]) => <ProfessionalRevenueCard name={name} price={price} />}
        />
      )}
      <DaySchedule
        date={projectionDate}
        maxDate={projectionMaxDate}
        onDateChange={setProjectionDate}
        today={today}
        failed={projectionFailed}
        isOwner={isOwner}
        dayScheduleMetrics={dayScheduleMetrics}
        dayScheduleMetricsLoading={dayScheduleMetricsLoading}
      />
      <ProjectedRevenue
        date={projectionDate}
        maxDate={projectionMaxDate}
        onDateChange={setProjectionDate}
        today={today}
        failed={projectionFailed}
        isOwner={isOwner}
        projectedRevenueMetrics={projectedRevenueMetrics}
        projectedRevenueMetricsLoading={projectedRevenueMetricsLoading}
      />
      <div className="bg-dark-200 border border-gray-800 rounded-custom p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4"><h3 className="text-lg font-normal flex items-center gap-2 uppercase"><span className="font-condensed font-normal text-2xl">$</span>Faturamento</h3><DatePicker value={revenueByDate} onChange={(iso) => setRevenueByDate(iso)} todayISO={today} /></div>
        <div className="text-3xl font-normal text-white mb-2">{dailyMetricsLoading ? <span className="text-gray-500 text-xl">...</span> : <>R$ {formatMoneyBR(metricsDay?.selected_day?.revenue)}</>}</div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4 items-start">
          <div className="bg-dark-100 border border-gray-800 rounded-custom p-4"><div className="uppercase text-xs text-gray-500 mb-1">Concluídos</div><div className="text-xl font-normal text-green-400">{Number(metricsDay?.selected_day?.completed || 0)}</div></div>
          <div className="relative bg-dark-100 border border-gray-800 rounded-custom p-4"><div className="uppercase text-xs text-gray-500 mb-1">Cancelados</div><div className="absolute right-3 top-3 inline-flex items-center rounded-full border border-red-400/30 bg-red-400/10 px-2.5 py-1 text-xs text-red-400">{Number(metricsDay?.selected_day?.cancellation_rate || 0).toFixed(1)}%</div><div className="text-xl font-normal text-red-400">{Number(metricsDay?.selected_day?.canceled || 0)}</div></div>
          <div className="bg-dark-100 border border-gray-800 rounded-custom p-4"><div className="uppercase text-xs text-gray-500 mb-1">Fechamento</div><div className="text-xl font-normal text-white">{Number(metricsDay?.selected_day?.completion_rate || 0).toFixed(1)}%</div><div className="uppercase mt-2 inline-flex items-center rounded-full border border-gray-700 bg-transparent px-3 py-1 text-xs text-gray-500">Sobre {Number(metricsDay?.selected_day?.total || 0)} Agendamentos</div></div>
          <div className="bg-dark-100 border border-gray-800 rounded-custom p-4"><div className="uppercase text-xs text-gray-500 mb-1">Ticket médio</div><div className="text-xl font-normal text-primary">R$ {formatMoneyBR(metricsDay?.selected_day?.average_ticket)}</div></div>
        </div>
        {isOwner && filteredProfessionalRevenue.length > 0 && (
          <div className="mb-4">
            <ScrollableCardsRow
              items={filteredProfessionalRevenue}
              keyExtractor={([name]) => String(name)}
              cardClassName="bg-dark-100 border border-gray-800 rounded-custom p-4"
              renderItem={([name, price]) => <ProfessionalRevenueCard name={name} price={price} />}
            />
          </div>
        )}
        <div className="mt-2 bg-dark-100 border border-gray-800 rounded-custom p-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3"><div className="text-sm text-white-500 uppercase tracking-wide">Faturamento mês</div><MonthSelect value={revenueByMonth} onChange={setRevenueByMonth} todayISO={today} /></div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 items-start">
            <div className="bg-dark-200 border border-gray-800 rounded-custom p-4"><div className="uppercase text-xs text-gray-500 mb-1">Concluídos</div><div className="text-xl font-normal text-green-400">{Number(periodMetrics?.period?.completed || 0)}</div></div>
            <div className="relative bg-dark-200 border border-gray-800 rounded-custom p-4"><PeriodRevenueBadge value={monthlyPartnerPercentageChange} /><div className="uppercase text-xs text-gray-500 mb-1 pr-20">Faturamento</div><div className="text-xl font-normal text-primary">{periodMetricsLoading ? '...' : `R$ ${formatMoneyBR(periodMetrics?.period?.revenue)}`}</div></div>
            <div className="bg-dark-200 border border-gray-800 rounded-custom p-4"><div className="uppercase text-xs text-gray-500 mb-1">Média por {counterSingular}</div><div className="text-xl font-normal text-white">{periodMetricsLoading ? '...' : `R$ ${formatMoneyBR(periodMetrics?.period?.average_per_appointment)}`}</div></div>
          </div>
          {isOwner && periodProfessionalRevenue.length > 0 && <PeriodProfessionalsScroller items={periodProfessionalRevenue} />}
        </div>
      </div>
    </div>
    </>
  );
}
