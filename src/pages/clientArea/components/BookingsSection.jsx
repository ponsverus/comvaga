import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Share2 } from 'lucide-react';
import { supabase } from '../../../supabase';
import { withAuthRetry } from '../../../utils/authSession';
import { normalizeBusinessGroup } from '../../../utils/businessGroupResolution';
import { ptBR } from '../../../feedback/messages/ptBR';
import { useFeedback } from '../../../feedback/useFeedback';
import { bookingTime, useBookingDeadline } from '../../../hooks/useBookingDeadline';
import { createHistoryPdfFile, loadHistoryPdfRenderer, shareHistoryPdf } from '../../../utils/appointmentPdf';
import { formatMoneyBR, getAppointmentPrice } from '../../../utils/money';
import { fetchOfficialDate } from '../../../utils/officialDate';
import TextLimitNotice from '../../../components/TextLimitNotice';
import { FIELD_LIMITS, limitFieldText } from '../../../utils/fieldLimits';
import { CalendarIcon } from '../../../components/icons';
import ReviewStar from './ReviewStar';
import {
  formatDateBRFromISO,
  getStatusColor,
  getStatusText,
} from '../utils';

function BookingGroup({
  title,
  items,
  reviewsByBooking,
  reviewTarget,
  reviewRating,
  setReviewRating,
  reviewText,
  setReviewText,
  reviewLoading,
  onCancel,
  reachedDeadline = null,
  onRebook,
  onOpenReview,
  onSubmitReview,
  shareState,
  onShare,
}) {
  const [commentOpenFor, setCommentOpenFor] = useState(null);
  const commentInputRef = useRef(null);
  const commentInputId = useId();
  const [clippedText, setClippedText] = useState(null);
  const showLimitNotice = clippedText !== null && reviewText === clippedText;

  const changeComment = (text) => {
    const value = limitFieldText(text, FIELD_LIMITS.reviews_comment);
    setClippedText(value === text ? null : value);
    setReviewText(value);
  };

  useEffect(() => {
    if (commentOpenFor) commentInputRef.current?.focus();
  }, [commentOpenFor]);

  const sendDisabled = reviewLoading || !Number.isInteger(reviewRating) || reviewRating < 1 || reviewRating > 5;

  if (!items.length) return null;

  return (
    <div className="mb-6">
      <div className="flex items-center justify-between mb-3">
        <div className="text-xs sm:text-sm text-gray-400 uppercase tracking-wide">{title}</div>
        <div className="text-xs text-gray-500">{items.length}</div>
      </div>
      <div className="space-y-4">
        {items.map((booking) => {
          const reviewedProfessionalName = String(booking.professionals?.name || '').trim();
          const canRebookAppointment =
            ['completed', 'canceled_by_client', 'canceled_by_professional'].includes(String(booking.status || '')) &&
            !!booking.business_slug &&
            !!booking.professional_id &&
            !!booking.service_id;
          const canSubmitReview =
            String(booking.status || '') === 'completed' &&
            !reviewsByBooking[booking.id];
          const reviewOpen = canSubmitReview && reviewTarget?.id === booking.id;
          const commentOpen = commentOpenFor === booking.id;
          const canShareBooking = booking.status === 'completed' || String(booking.status || '').includes('canceled');
          const canCancel = booking.status === 'scheduled' && reachedDeadline !== null
            && reachedDeadline < bookingTime(booking.date, booking.start_time);
          const actionCount = Number(canSubmitReview) + Number(canShareBooking) + Number(canRebookAppointment) + Number(canCancel);
          const actionColumns = actionCount === 3 ? 'grid-cols-2 sm:grid-cols-3' : actionCount === 2 ? 'grid-cols-2' : 'grid-cols-1';

          return (
            <div key={booking.id} className="overflow-hidden bg-dark-200 border border-gray-800 rounded-custom">
              <div className="p-4 sm:p-5">
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div className="flex-1 min-w-0">
            <h3 className="text-lg font-normal text-white mb-1">{booking.professionals?.businesses?.name || '—'}</h3>
            <p className="text-sm text-gray-400 mb-2 uppercase">PROF: {booking.professionals?.name || '—'}</p>
            <p className="text-sm text-primary">{booking.services?.name || '—'}</p>
                  </div>
                  <div className={`shrink-0 inline-flex px-3 py-1 rounded-button text-xs border ${getStatusColor(booking.status)}`}>
                    {getStatusText(booking.status)}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3 sm:gap-4 mb-4">
                  <div>
                    <div className="text-xs text-gray-500 mb-1">DATA</div>
                    <div className="text-sm text-white">{formatDateBRFromISO(booking.date)}</div>
                  </div>
                  <div>
              <div className="text-xs text-gray-500 mb-1">{'HORÁRIO'}</div>
              <div className="text-sm text-white">{booking.start_time_label || '—'}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 mb-1">VALOR</div>
                    <div className="text-sm text-white">R$ {formatMoneyBR(getAppointmentPrice(booking))}</div>
                  </div>
                </div>
                <div className={`grid items-stretch gap-2 ${actionColumns}`}>
                  {canSubmitReview && (
                    <button
                      type="button"
                      onClick={() => {
                        setCommentOpenFor(null);
                        setClippedText(null);
                        onOpenReview(booking);
                      }}
                      className="min-w-0 w-full px-2 py-2 bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/50 text-blue-400 rounded-button text-sm transition-all uppercase whitespace-normal break-words"
                    >
                      DEPOIMENTO
                    </button>
                  )}
                  {canShareBooking && (
                      <button
                        type="button"
                        onClick={() => onShare(booking)}
                        disabled={!shareState.ready || shareState.sharingId !== null}
                        className="inline-flex min-w-0 w-full items-center justify-center gap-2 px-2 py-2 bg-primary/20 hover:bg-primary/30 border border-primary/50 text-primary rounded-button text-sm transition-all uppercase disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        <Share2 size={16} className="shrink-0" aria-hidden="true" />
                  <span className="min-w-0 whitespace-normal break-words">{shareState.sharingId === booking.id ? 'COMPARTILHANDO...' : shareState.failed ? 'PDF INDISPONÍVEL' : !shareState.ready ? 'PREPARANDO PDF...' : 'COMPARTILHAR'}</span>
                      </button>
                  )}
                  {canCancel && (
                    <button
                      onClick={() => onCancel(booking.id)}
                      className="w-full py-2 bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 text-red-400 rounded-button text-sm transition-all"
                    >
                      CANCELAR
                    </button>
                  )}
                  {canRebookAppointment && (
                    <button
                      onClick={() => onRebook(booking)}
                      className={`min-w-0 w-full px-2 py-2 bg-transparent hover:bg-green-500/10 border border-green-500/50 text-green-400 rounded-button text-sm transition-all uppercase whitespace-normal break-words ${actionCount === 3 ? 'col-span-2 sm:col-span-1' : ''}`}
                    >
                      AGENDAR
                    </button>
                  )}
                </div>
              </div>
              {reviewOpen && (
                <div className="border-t border-gray-800 px-3 py-3 sm:px-5">
                  <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
                    <div className="flex shrink-0 items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map((nota) => (
                        <ReviewStar
                          key={nota}
                          active={reviewRating >= nota}
                          onClick={() => setReviewRating(nota)}
                          label={`${nota} estrela${nota > 1 ? 's' : ''}`}
                        />
                      ))}
                    </div>

                    <div className="order-3 flex w-full flex-col gap-2 sm:order-2 sm:ml-auto sm:w-auto sm:flex-row sm:items-stretch">
                      <button
                        type="button"
                        onClick={() => {
                          setCommentOpenFor(booking.id);
                          commentInputRef.current?.focus();
                        }}
                        disabled={reviewLoading}
                        aria-controls={commentOpen ? commentInputId : undefined}
                        aria-expanded={commentOpen}
                        className="w-full rounded-button border border-primary/50 bg-transparent px-4 py-2 text-sm font-normal uppercase text-primary transition-colors hover:border-primary hover:bg-primary/10 disabled:opacity-60 sm:w-auto"
                      >
                        COMENTAR
                      </button>
                      <button
                        type="button"
                        onClick={onSubmitReview}
                        disabled={sendDisabled}
                        className="w-full shrink-0 rounded-button border border-primary/50 bg-primary/20 px-4 py-2 text-sm font-normal uppercase text-primary transition-colors hover:border-primary hover:bg-primary/30 disabled:opacity-60 sm:w-auto sm:bg-transparent"
                      >
                        {reviewLoading
                          ? 'ENVIANDO...'
                          : `ENVIAR${reviewedProfessionalName ? ` PARA ${reviewedProfessionalName}` : ''}`}
                      </button>
                    </div>
                    {commentOpen && (
                      <div className="order-2 min-w-0 sm:order-3 sm:w-full">
                        <div className="flex min-w-0 items-center gap-2">
                          <label htmlFor={commentInputId} className="shrink-0 whitespace-nowrap text-sm font-normal uppercase text-gray-500 sm:tracking-wide">
                            Comentário:
                          </label>
                          <input
                            id={commentInputId}
                            ref={commentInputRef}
                            type="text"
                            value={reviewText}
                            onChange={(event) => changeComment(event.target.value)}
                            aria-describedby={showLimitNotice ? `${commentInputId}-limit` : undefined}
                            disabled={reviewLoading}
                            className="min-w-0 flex-1 bg-transparent px-0 py-2 text-sm text-white outline-none disabled:opacity-60"
                          />
                        </div>
                        {showLimitNotice && (
                          <TextLimitNotice id={`${commentInputId}-limit`} limit={FIELD_LIMITS.reviews_comment} />
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function BookingsSection({
  clientName = '',
  groups,
  hasMore,
  loadingMore,
  onLoadMore,
  onCancel,
  onRebook,
  onOpenReview,
  reviewsByBooking,
  reviewTarget,
  reviewRating,
  setReviewRating,
  reviewText,
  setReviewText,
  reviewLoading,
  onSubmitReview,
}) {
  const feedback = useFeedback();
  const [serverNow, setServerNow] = useState(null);
  const deadlines = useMemo(() => groups.open.filter(({ status }) => status === 'scheduled')
    .map(({ date, start_time }) => bookingTime(date, start_time)), [groups.open]);
  const hasDeadlines = deadlines.length > 0;
  const reachedDeadline = useBookingDeadline(hasDeadlines ? serverNow : null, deadlines);

  useEffect(() => {
    if (!hasDeadlines) return;

    let active = true;
    let pending = false;
    const syncClock = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const payload = await fetchOfficialDate();
        if (active) setServerNow({ ...payload, receivedAt: Date.now() });
      } catch {
        // Keep the last valid sample. Focus and reconnection can retry.
      } finally {
        pending = false;
      }
    };
    syncClock();
    document.addEventListener('visibilitychange', syncClock);
    window.addEventListener('online', syncClock);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', syncClock);
      window.removeEventListener('online', syncClock);
    };
  }, [hasDeadlines]);

  const [renderer, setRenderer] = useState(null);
  const [groupsByType, setGroupsByType] = useState({});
  const [preparationFailed, setPreparationFailed] = useState(false);
  const [sharingId, setSharingId] = useState(null);
  const shareLock = useRef(false);
  const preparationAlertShownRef = useRef(false);
  const typeRequests = useRef(new Map());
  const typesKey = JSON.stringify([...new Set([...groups.completed, ...groups.canceled]
    .map((booking) => booking.professionals?.businesses?.business_type)
    .filter((type) => typeof type === 'string' && type.trim()))].sort());

  const reportPreparationFailure = useCallback((context, error) => {
    console.error(context, error);
    setPreparationFailed(true);
    if (preparationAlertShownRef.current) return;
    preparationAlertShownRef.current = true;
    feedback.showCustom({
      title: 'Agendamentos',
      body: 'Falha ao preparar o PDF. Recarregue a página e tente novamente.',
      variant: 'danger',
      screen: 'dark',
      buttonText: 'OK',
    });
  }, [feedback]);

  useEffect(() => {
    let active = true;
    loadHistoryPdfRenderer().then((value) => {
      if (active) setRenderer(value);
    }).catch((error) => {
      if (active) reportPreparationFailure('Falha ao preparar PDF do cliente.', error);
    });
    return () => { active = false; };
  }, [reportPreparationFailure]);

  useEffect(() => {
    let active = true;
    const types = JSON.parse(typesKey);
    Promise.all(types.map((type) => {
      if (!typeRequests.current.has(type)) {
        typeRequests.current.set(type, withAuthRetry(
          () => supabase.rpc('business_type_group', { p_type: type }),
          6000,
          'business-type-group'
        )
          .then(({ data, error }) => {
            if (error) throw error;
            const group = normalizeBusinessGroup(data);
            if (!group) throw new Error('Grupo de atendimento desconhecido');
            return [type, group];
          }).catch((error) => {
            typeRequests.current.delete(type);
            throw error;
          }));
      }
      return typeRequests.current.get(type);
    })).then((entries) => {
      if (active) setGroupsByType(Object.fromEntries(entries));
    }).catch((error) => {
      if (active) reportPreparationFailure('Falha ao preparar termos do PDF.', error);
    });
    return () => { active = false; };
  }, [reportPreparationFailure, typesKey]);

  const ready = !!renderer && !preparationFailed && JSON.parse(typesKey).every((type) => groupsByType[type]);
  const shareState = { ready, failed: preparationFailed, sharingId };
  const onShare = async (booking) => {
    if (!ready || shareLock.current) return;
    shareLock.current = true;
    setSharingId(booking.id);
    try {
      const business = booking.professionals?.businesses;
      const group = groupsByType[business?.business_type] || 'services';
      const file = createHistoryPdfFile(renderer, {
        filename: `agendamento-${booking.id}.pdf`,
        fields: [
        ['NEGÓCIO', business?.name],
          ['CLIENTE', clientName],
          ['PROFISSIONAL', booking.professionals?.name],
          [ptBR.dashboard.business.item_singular[group].toUpperCase(), booking.services?.name],
          ['DATA', formatDateBRFromISO(booking.date)],
        ['HORÁRIO', booking.start_time_label],
          ['VALOR', `R$ ${formatMoneyBR(getAppointmentPrice(booking))}`],
          ['STATUS', getStatusText(booking.status)],
        ],
      });
      await shareHistoryPdf(file);
    } catch (error) {
      console.error('Falha ao compartilhar PDF do cliente.', error);
      feedback.showCustom({
        title: 'Compartilhamento',
        body: 'Falha ao compartilhar o PDF. Tente novamente.',
        variant: 'danger',
        screen: 'dark',
        buttonText: 'OK',
      });
    } finally {
      shareLock.current = false;
      setSharingId(null);
    }
  };
  const hasBookings = groups.open.length || groups.canceled.length || groups.completed.length;

  return (
    <div>
      {hasBookings ? (
        <>
          <BookingGroup
            title="EM ABERTO"
            shareState={shareState}
            onShare={onShare}
            items={groups.open}
            reachedDeadline={reachedDeadline}
            reviewsByBooking={reviewsByBooking}
            reviewTarget={reviewTarget}
            reviewRating={reviewRating}
            setReviewRating={setReviewRating}
            reviewText={reviewText}
            setReviewText={setReviewText}
            reviewLoading={reviewLoading}
            onCancel={onCancel}
            onRebook={onRebook}
            onOpenReview={onOpenReview}
            onSubmitReview={onSubmitReview}
          />
          <BookingGroup
          title={'CONCLUÍDOS'}
            shareState={shareState}
            onShare={onShare}
            items={groups.completed}
            reviewsByBooking={reviewsByBooking}
            reviewTarget={reviewTarget}
            reviewRating={reviewRating}
            setReviewRating={setReviewRating}
            reviewText={reviewText}
            setReviewText={setReviewText}
            reviewLoading={reviewLoading}
            onCancel={onCancel}
            onRebook={onRebook}
            onOpenReview={onOpenReview}
            onSubmitReview={onSubmitReview}
          />
          <BookingGroup
            title="CANCELADOS"
            shareState={shareState}
            onShare={onShare}
            items={groups.canceled}
            reviewsByBooking={reviewsByBooking}
            reviewTarget={reviewTarget}
            reviewRating={reviewRating}
            setReviewRating={setReviewRating}
            reviewText={reviewText}
            setReviewText={setReviewText}
            reviewLoading={reviewLoading}
            onCancel={onCancel}
            onRebook={onRebook}
            onOpenReview={onOpenReview}
            onSubmitReview={onSubmitReview}
          />
        </>
      ) : (
        <div className="flex flex-col items-center py-12 gap-4">
          <CalendarIcon className="block w-16 h-16 text-gray-500 opacity-40" />
          <Link to="/" className="inline-block px-6 py-3 bg-gradient-to-r from-primary to-yellow-600 text-black rounded-button hover:shadow-lg transition-all">
            AGENDAR
          </Link>
        </div>
      )}
      {hasMore && (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loadingMore}
          className="mt-2 w-full py-2 bg-primary/20 hover:bg-primary/30 border border-primary/50 text-primary rounded-button text-sm font-normal uppercase disabled:opacity-60"
        >
          {loadingMore ? 'CARREGANDO...' : 'CARREGAR MAIS'}
        </button>
      )}
    </div>
  );
}
