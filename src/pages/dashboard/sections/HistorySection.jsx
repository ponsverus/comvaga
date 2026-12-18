import { formatDateBR } from '../../../shared/lib/date/formatDateBR';
import { useEffect, useRef, useState } from 'react';
import { Share2 } from 'lucide-react';
import DatePicker from '../components/DatePicker';
import { createHistoryPdfFile, loadHistoryPdfRenderer, shareHistoryPdf } from '../../../features/appointments/appointmentPdf';
import { formatMoneyBR, getAppointmentPrice } from '../../../shared/lib/money';
import { ptBR } from '../../../feedback/messages/ptBR.js';
import { useFeedback } from '../../../feedback/useFeedback';
import { computeStatusFromDb, getAppointmentDate, getAppointmentStartTime, isCancelStatus, isDoneStatus } from '../rules/appointmentRules';
import { getBizLabel } from '../dashboardViewData';

export default function HistorySection({
  businessName = '',
  businessGroup = null,
  historyData,
  setHistoryData,
  today,
  appointmentsHistory,
  historyHasMore,
  loadMoreHistory,
  historyLoadingMore,
  historyError,
}) {
  const feedback = useFeedback();
  const shareLock = useRef(false);
  const [sharingId, setSharingId] = useState(null);
  const [pdfRenderer, setPdfRenderer] = useState(null);
  const [pdfPreparationError, setPdfPreparationError] = useState(false);
  const historyErrorMessage = historyError ? ptBR.dashboard?.history_load_error : null;

  useEffect(() => {
    let active = true;
    loadHistoryPdfRenderer().then((renderer) => {
      if (active) setPdfRenderer(renderer);
    }).catch((error) => {
      console.error('Falha ao preparar o PDF do historico.', { name: error?.name, message: error?.message });
      if (active) {
        setPdfPreparationError(true);
        feedback.showMessage('alerts.pdf_prepare_error', { section: ptBR.dashboard.alert_titles.history });
      }
    });
    return () => { active = false; };
  }, [feedback]);

  useEffect(() => {
    if (historyError) feedback.showMessage(historyError);
  }, [feedback, historyError]);

  const shareAppointment = async (appointment) => {
    if (shareLock.current || !pdfRenderer || !getBizLabel(businessGroup, 'item_singular')) return;
    shareLock.current = true;
    setSharingId(appointment.id);
    try {
      const status = computeStatusFromDb(appointment);
      const statusText = isCancelStatus(status) ? 'CANCELADO' : isDoneStatus(status) ? 'CONCLUÍDO' : 'AGENDADO';
      const price = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
        .format(Number(getAppointmentPrice(appointment)));
      const file = createHistoryPdfFile(pdfRenderer, {
        filename: `agendamento-${appointment.id}.pdf`,
        fields: [
          ['NEGÓCIO', businessName],
          ['CLIENTE', appointment.client?.name],
          ['PROFISSIONAL', appointment.professionals?.name],
          [getBizLabel(businessGroup, 'item_singular').toUpperCase(), appointment.services?.name],
          ['DATA', formatDateBR(getAppointmentDate(appointment), 'Selecionar')],
          ['HORÁRIO', getAppointmentStartTime(appointment)],
          ['VALOR', price],
          ['STATUS', statusText],
        ],
      });
      await shareHistoryPdf(file);
    } catch (error) {
      console.error('Falha no compartilhamento do historico.', {
        name: error?.name || 'Error',
        message: error?.message || 'Erro sem mensagem',
        secureContext: window.isSecureContext,
        nativeShareAvailable: typeof navigator.share === 'function',
      });
      feedback.showMessage('alerts.pdf_share_error');
    } finally {
      shareLock.current = false;
      setSharingId(null);
    }
  };

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
        <h2 className="uppercase text-2xl font-normal">Histórico</h2>
        <DatePicker value={historyData} onChange={(iso) => setHistoryData(iso)} todayISO={today} />
      </div>
      {appointmentsHistory.length > 0 ? (
        <div className="space-y-3">
          {appointmentsHistory.map(a => {
            const st = computeStatusFromDb(a);
            const isCancel = isCancelStatus(st);
            const isDone = isDoneStatus(st);
            const actualPrice = getAppointmentPrice(a);
            return (
              <div key={a.id} className={`bg-dark-200 border rounded-custom p-4 ${isCancel ? 'border-red-500/30' : 'border-gray-800'}`}>
                <div className="flex items-start justify-between gap-2 mb-1">
                  <p className="text-base font-normal text-white truncate uppercase">{a.client?.name || '—'}</p>
                  <div className={`uppercase px-3 py-1 rounded-button text-sm shrink-0 ${isCancel ? 'bg-red-500/20 border border-red-500/50 text-red-300' : isDone ? 'bg-green-500/20 border border-green-500/50 text-green-300' : 'bg-blue-500/20 border border-blue-500/50 text-blue-300'}`}>
                    {isCancel ? 'Cancelado' : isDone ? 'Concluído' : 'Agendado'}
                  </div>
                </div>
                <p className="text-sm text-gray-500 truncate mb-0.5 uppercase">Prof: {a.professionals?.name || '—'}</p>
                <p className="text-sm text-primary truncate mb-3">{a.services?.name || '—'}</p>
                <div className="grid grid-cols-3 gap-4 mb-4">
                  <div><div className="uppercase text-sm text-gray-500">Data</div><div className="text-sm">{formatDateBR(getAppointmentDate(a), 'Selecionar')}</div></div>
                  <div><div className="uppercase text-sm text-gray-500">Horário</div><div className="text-sm">{getAppointmentStartTime(a)}</div></div>
                  <div><div className="uppercase text-sm text-gray-500">Valor</div><div className="text-sm">R$ {formatMoneyBR(actualPrice)}</div></div>
                </div>
                <button
                  type="button"
                  onClick={() => shareAppointment(a)}
                  disabled={sharingId !== null || !pdfRenderer || !getBizLabel(businessGroup, 'item_singular')}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-primary/50 bg-primary/20 py-3 px-4 text-sm font-normal uppercase text-primary hover:bg-primary/30 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <Share2 size={18} aria-hidden="true" className="shrink-0" />
                  {pdfPreparationError ? 'PDF indisponível' : !pdfRenderer ? 'Preparando PDF...' : sharingId === a.id ? 'Compartilhando...' : 'Compartilhar'}
                </button>
              </div>
            );
          })}
        </div>
      ) : !historyErrorMessage ? <div className="text-gray-500 text-center py-12">...</div> : null}
      {historyHasMore && (
        <button onClick={loadMoreHistory} disabled={historyLoadingMore} className="mt-12 w-full py-3 bg-primary/20 hover:bg-primary/30 border border-primary/50 text-primary rounded-button text-sm transition-all uppercase disabled:opacity-60 disabled:cursor-not-allowed">
          {historyLoadingMore ? 'Carregando...' : 'Carregar mais'}
        </button>
      )}
    </div>
  );
}
