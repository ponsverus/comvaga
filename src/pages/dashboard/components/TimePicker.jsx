import { useCallback, useEffect, useId, useRef, useState } from 'react';
import ModalDialog from '../../../shared/ui/ModalDialog';
import { X } from 'lucide-react';

const WHEEL_ITEM = 36;
const WHEEL_HOURS = Array.from({ length: 24 }, (_, i) => i);
const WHEEL_MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);

export default function TimePicker({ value, onChange, triggerClassName = '' }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('h');
  const [view, setView] = useState('clock');
  const [hour, setHour] = useState(8);
  const [minute, setMinute] = useState(0);

  const triggerRef = useRef(null);
  const titleId = useId();
  const transitionRef = useRef(null);
  const canvasRef = useRef(null);
  const hourWheelRef = useRef(null);
  const minuteWheelRef = useRef(null);
  const dragging = useRef(false);
  const modeRef = useRef('h');
  const hourRef = useRef(8);
  const minuteRef = useRef(0);

  useEffect(() => { modeRef.current = mode; }, [mode]);
  useEffect(() => { hourRef.current = hour; }, [hour]);
  useEffect(() => { minuteRef.current = minute; }, [minute]);

  const pad = (n) => String(n).padStart(2, '0');
  const display = value ? String(value).slice(0, 5) : '-';
  const ang = useCallback((i, total) => (i / total) * Math.PI * 2 - Math.PI / 2, []);

  const drawHours = useCallback((ctx, cx, cy) => {
    const am = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    am.forEach((n, i) => {
      const a = ang(i, 12);
      const x = cx + 96 * Math.cos(a);
      const y = cy + 96 * Math.sin(a);
      const active = hour === n;
      if (active) {
        ctx.beginPath();
        ctx.arc(x, y, 19, 0, Math.PI * 2);
        ctx.fillStyle = '#d4a017';
        ctx.fill();
      }
      ctx.fillStyle = active ? '#000' : '#e8e8e8';
      ctx.font = `${active ? 600 : 400} 15px system-ui`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(n), x, y);
    });

    const pm = [0, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
    pm.forEach((n, i) => {
      const a = ang(i, 12);
      const x = cx + 63 * Math.cos(a);
      const y = cy + 63 * Math.sin(a);
      const label = n === 0 ? '00' : String(n);
      const active = hour === n;
      if (active) {
        ctx.beginPath();
        ctx.arc(x, y, 16, 0, Math.PI * 2);
        ctx.fillStyle = '#d4a017';
        ctx.fill();
      }
      ctx.fillStyle = active ? '#000' : '#727272';
      ctx.font = `${active ? 600 : 400} 12px system-ui`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y);
    });
  }, [ang, hour]);

  const drawMinutes = useCallback((ctx, cx, cy) => {
    const radius = 96;
    for (let i = 0; i < 60; i++) {
      const a = ang(i, 60);
      if (i % 5 !== 0) {
        ctx.beginPath();
        ctx.moveTo(cx + (radius + 5) * Math.cos(a), cy + (radius + 5) * Math.sin(a));
        ctx.lineTo(cx + (radius + 10) * Math.cos(a), cy + (radius + 10) * Math.sin(a));
        ctx.strokeStyle = '#3a3a3c';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        continue;
      }
      const x = cx + radius * Math.cos(a);
      const y = cy + radius * Math.sin(a);
      const active = minute === i;
      if (active) {
        ctx.beginPath();
        ctx.arc(x, y, 19, 0, Math.PI * 2);
        ctx.fillStyle = '#d4a017';
        ctx.fill();
      }
      ctx.fillStyle = active ? '#000' : '#e8e8e8';
      ctx.font = `${active ? 600 : 400} 14px system-ui`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pad(i), x, y);
    }
  }, [ang, minute]);

  const drawHand = useCallback((ctx, cx, cy) => {
    const am = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const pm = [0, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
    let angle;
    let radius;

    if (mode === 'h') {
      const isPM = hour >= 13 || hour === 0;
      radius = isPM ? 63 : 96;
      const idx = isPM ? pm.indexOf(hour) : am.indexOf(hour);
      angle = ang(idx < 0 ? 0 : idx, 12);
    } else {
      radius = 96;
      angle = ang(minute, 60);
    }

    const ex = cx + radius * Math.cos(angle);
    const ey = cy + radius * Math.sin(angle);

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.strokeStyle = 'rgba(212,160,23,0.8)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#d4a017';
    ctx.fill();

    const gradient = ctx.createRadialGradient(ex, ey, 0, ex, ey, 22);
    gradient.addColorStop(0, 'rgba(212,160,23,0.18)');
    gradient.addColorStop(1, 'rgba(212,160,23,0)');
    ctx.beginPath();
    ctx.arc(ex, ey, 22, 0, Math.PI * 2);
    ctx.fillStyle = gradient;
    ctx.fill();
  }, [ang, hour, minute, mode]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = window.devicePixelRatio || 1;
    const size = 256;

    if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = size / 2;
    const cy = size / 2;

    ctx.clearRect(0, 0, size, size);
    ctx.beginPath();
    ctx.arc(cx, cy, cx - 4, 0, Math.PI * 2);
    ctx.fillStyle = '#1e1e20';
    ctx.fill();

    if (mode === 'h') {
      [96, 63].forEach((r) => {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.lineWidth = 1;
        ctx.stroke();
      });
    }

    if (mode === 'h') drawHours(ctx, cx, cy);
    else drawMinutes(ctx, cx, cy);
    drawHand(ctx, cx, cy);
  }, [drawHand, drawHours, drawMinutes, mode]);

  useEffect(() => {
    if (!open || view !== 'clock') return;
    const frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [open, view, draw]);

  useEffect(() => {
    if (!open || view !== 'grid') return undefined;
    const frame = requestAnimationFrame(() => {
      if (hourWheelRef.current) hourWheelRef.current.scrollTop = hourRef.current * WHEEL_ITEM;
      if (minuteWheelRef.current) {
        minuteWheelRef.current.scrollTop = Math.min(11, Math.round(minuteRef.current / 5)) * WHEEL_ITEM;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [open, view]);

  const cancelTransition = useCallback(() => {
    clearTimeout(transitionRef.current);
    transitionRef.current = null;
    dragging.current = false;
  }, []);

  useEffect(() => () => cancelTransition(), [cancelTransition]);

  function openPicker() {
    cancelTransition();
    if (value) {
      const [h, m] = String(value).split(':').map(Number);
      if (Number.isFinite(h)) {
        setHour(h);
        hourRef.current = h;
      }
      if (Number.isFinite(m)) {
        setMinute(m);
        minuteRef.current = m;
      }
    } else {
      setHour(8);
      hourRef.current = 8;
      setMinute(0);
      minuteRef.current = 0;
    }
    setMode('h');
    modeRef.current = 'h';
    dragging.current = false;
    setView('clock');
    setOpen(true);
  }

  function switchView(next) {
    if (next === view) return;
    cancelTransition();
    setMode('h');
    modeRef.current = 'h';
    setView(next);
  }

  function pickHour(n) {
    setHour(n);
    hourRef.current = n;
  }

  function pickMinute(n) {
    setMinute(n);
    minuteRef.current = n;
  }

  function handleWheelScroll(kind, e) {
    const index = Math.round(e.currentTarget.scrollTop / WHEEL_ITEM);
    if (kind === 'h') {
      const next = Math.min(23, Math.max(0, index));
      if (next !== hourRef.current) pickHour(next);
    } else {
      const next = WHEEL_MINUTES[Math.min(11, Math.max(0, index))];
      if (next !== minuteRef.current) pickMinute(next);
    }
  }

  function selectWheelIndex(kind, element, index) {
    const items = kind === 'h' ? WHEEL_HOURS : WHEEL_MINUTES;
    const next = Math.min(items.length - 1, Math.max(0, index));
    if (kind === 'h') pickHour(items[next]);
    else pickMinute(items[next]);
    element.scrollTo({ top: next * WHEEL_ITEM, behavior: 'auto' });
  }

  function handleWheelKey(kind, e) {
    const currentIndex = kind === 'h' ? hourRef.current : Math.round(minuteRef.current / 5);
    let next;
    if (e.key === 'ArrowDown') next = currentIndex + 1;
    else if (e.key === 'ArrowUp') next = currentIndex - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = kind === 'h' ? 23 : 11;
    else return;
    e.preventDefault();
    selectWheelIndex(kind, e.currentTarget, next);
  }

  function closePicker() {
    cancelTransition();
    setOpen(false);
  }

  function clearPicker() {
    onChange('');
    closePicker();
  }

  function confirmPicker() {
    onChange(`${pad(hourRef.current)}:${pad(minuteRef.current)}`);
    closePicker();
  }

  function getPoint(e) {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const clientX = e.clientX;
    const clientY = e.clientY;
    return {
      x: (clientX - rect.left) * (256 / rect.width) - 128,
      y: (clientY - rect.top) * (256 / rect.height) - 128,
    };
  }

  function resolveSelection(e) {
    const pt = getPoint(e);
    if (!pt) return;
    const { x, y } = pt;
    const dist = Math.hypot(x, y);
    const angle = Math.atan2(y, x) + Math.PI / 2;
    const norm = (angle < 0 ? angle + Math.PI * 2 : angle) / (Math.PI * 2);
    const idx12 = Math.round(norm * 12) % 12;

    if (modeRef.current === 'h') {
      const am = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
      const pm = [0, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
      const nextHour = dist < 79 ? pm[idx12] : am[idx12];
      setHour(nextHour);
      hourRef.current = nextHour;
    } else {
      const nextMinute = (Math.round((norm * 60) / 5) * 5) % 60;
      setMinute(nextMinute);
      minuteRef.current = nextMinute;
    }
  }

  function handlePointerDown(e) {
    e.preventDefault();
    cancelTransition();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragging.current = true;
    resolveSelection(e);
    if (modeRef.current === 'h') {
      transitionRef.current = setTimeout(() => {
        transitionRef.current = null;
        setMode('m');
        modeRef.current = 'm';
        dragging.current = false;
      }, 340);
    }
  }

  function handlePointerMove(e) {
    e.preventDefault();
    if (!dragging.current) return;
    resolveSelection(e);
  }

  function handlePointerUp(e) {
    e.preventDefault();
    if (!dragging.current) return;
    dragging.current = false;
    if (modeRef.current === 'm') resolveSelection(e);
  }

  const portal = (
    <ModalDialog open={open} onDismiss={closePicker} labelledBy={titleId} overlayClassName="bg-black/55">
      <div
        onClick={closePicker}
        className="fixed inset-0"
      />

      <div
        className="relative z-[1] max-h-[calc(100dvh-2rem)] w-[292px] max-w-full overflow-y-auto overscroll-contain rounded-custom border border-[#2e2e30] bg-[#1c1c1e] px-4 pb-3.5 pt-4 shadow-[0_20px_60px_rgba(0,0,0,0.75)]"
      >
        <h2 id={titleId} className="sr-only">Horário</h2>
        <div className="mb-2.5 flex justify-end">
          <button
            type="button"
            onClick={closePicker}
            aria-label="Fechar"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#888] transition-colors hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mb-3 flex rounded-full bg-[#2a2a2d] p-[3px]">
          {[
            ['clock', 'Relógio'],
            ['grid', 'Horários'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => switchView(key)}
              className={`flex-1 cursor-pointer rounded-full border-0 py-2 text-xs uppercase tracking-[0.06em] transition-colors ${
                view === key ? 'bg-[#d4a017] font-semibold text-black' : 'bg-transparent text-[#888]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {view === 'clock' ? (
          <canvas
            ref={canvasRef}
            className="mx-auto block aspect-square h-auto w-[256px] max-w-full cursor-pointer rounded-full touch-none"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={cancelTransition}
          />
        ) : (
          <div className="flex min-h-[256px] flex-col justify-center">
            <div className="mb-1 flex justify-center gap-2.5 text-xs uppercase tracking-[0.06em] text-[#727272]">
              <span className="w-[90px] text-center">Hora</span>
              <span className="w-3" />
              <span className="w-[90px] text-center">Minutos</span>
            </div>
            <div className="relative flex justify-center gap-2.5">
              <div className="pointer-events-none absolute inset-x-0 top-[72px] h-9 border-y border-[#d4a017]" />
              {[
                { kind: 'h', label: 'Hora', ref: hourWheelRef, items: WHEEL_HOURS, selected: hour },
                { kind: 'm', label: 'Minutos', ref: minuteWheelRef, items: WHEEL_MINUTES, selected: Math.min(11, Math.round(minute / 5)) },
              ].map(({ kind, label, ref, items, selected }, col) => (
                <div key={kind} className="contents">
                  {col === 1 && <span className="self-center text-[28px] text-white">:</span>}
                  <div
                    ref={ref}
                    role="listbox"
                    tabIndex={0}
                    aria-label={label}
                    onScroll={(e) => handleWheelScroll(kind, e)}
                    onKeyDown={(e) => handleWheelKey(kind, e)}
                    aria-activedescendant={`${titleId}-${kind}-${selected}`}
                    className="h-[180px] w-[90px] snap-y snap-mandatory overflow-y-auto overscroll-contain py-[72px] text-center [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    {items.map((n, index) => (
                      <div
                        key={n}
                        id={`${titleId}-${kind}-${index}`}
                        role="option"
                        aria-selected={kind === 'h' ? hour === n : selected === index}
                        onClick={(e) => selectWheelIndex(kind, e.currentTarget.parentElement, index)}
                        className={`h-9 cursor-pointer snap-center text-[22px] leading-9 tabular-nums transition-colors ${
                          (kind === 'h' ? hour === n : selected === index) ? 'text-white' : 'text-[#727272]'
                        }`}
                      >
                        {pad(n)}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-3.5 flex justify-between">
          <button
            type="button"
            onClick={clearPicker}
            className="cursor-pointer rounded-full border border-[#3a3a3c] bg-transparent px-5 py-2 text-xs font-medium uppercase tracking-[0.06em] text-[#888]"
          >
            Limpar
          </button>
          <button
            type="button"
            onClick={confirmPicker}
            className="cursor-pointer rounded-full border-0 bg-[#d4a017] px-6 py-2 text-xs font-semibold uppercase tracking-[0.06em] text-black"
          >
            Definir
          </button>
        </div>
      </div>
    </ModalDialog>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={openPicker}
        className={triggerClassName || 'w-full flex items-center justify-between px-4 py-3 bg-dark-200 border border-gray-800 rounded-custom text-white hover:border-gray-700 focus:border-primary/50 focus:outline-none transition-colors'}
      >
        <span className="text-sm font-normal tabular-nums">{display}</span>
        <span className="pointer-events-none flex items-center justify-center w-5 h-5 rounded-full bg-dark-100 border border-gray-800 text-gray-400 text-xs shrink-0">
          ▾
        </span>
      </button>
      {portal}
    </>
  );
}
