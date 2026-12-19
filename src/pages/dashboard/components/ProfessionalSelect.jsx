import { useId, useRef, useState } from 'react';
import FloatingPopover from '../../../shared/ui/FloatingPopover';
import { ChevronDown } from 'lucide-react';
import { CheckIcon } from '../../../shared/ui/icons';

export default function ProfessionalSelect({
  value,
  onChange,
  professionals = [],
  placeholder = 'Selecione',
  activeOnly = true,
  required = false,
  buttonClassName = '',
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const triggerId = useId();

  const visibleProfessionals = activeOnly
    ? (professionals || []).filter(p => p.status === 'active')
    : (professionals || []);

  const selected = visibleProfessionals.find(p => p.id === value) || null;

  function select(id) {
    onChange(id);
    setOpen(false);
  }

  function getInicial(name) {
    return String(name || '?')[0].toUpperCase();
  }

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        id={triggerId}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? `${triggerId}-popover` : undefined}
        type="button"
        onClick={() => setOpen(o => !o)}
        className={buttonClassName || [
          'w-full flex items-center gap-3 px-4 py-3 bg-dark-200 border rounded-custom text-sm font-normal transition-colors focus:outline-none',
          open ? 'border-primary/50' : 'border-gray-800 hover:border-gray-700',
          required && !value ? 'border-red-500/50' : '',
        ].join(' ')}
      >
        {selected ? (
          <>
            <div className="w-7 h-7 rounded-full bg-gradient-to-br from-primary to-yellow-600 flex items-center justify-center text-black text-xs font-normal shrink-0">
              {getInicial(selected.name)}
            </div>
            <div className="flex-1 text-left min-w-0">
              <div className="text-white truncate uppercase">{selected.name}</div>
              {selected.occupation && (
                <div className="text-[11px] text-gray-500 truncate">{selected.occupation}</div>
              )}
            </div>
          </>
        ) : (
          <span className="text-gray-500 flex-1 text-left uppercase">{placeholder}</span>
        )}
        <ChevronDown className={`w-4 h-4 text-gray-500 transition-transform shrink-0 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <FloatingPopover
          anchorRef={triggerRef}
          onClose={() => setOpen(false)}
          id={`${triggerId}-popover`}
          labelledBy={triggerId}
          matchReferenceWidth
          maxHeight="13rem"
          className="bg-dark-100 border border-gray-800 rounded-custom shadow-2xl py-1"
        >
          {visibleProfessionals.length === 0 ? (
            <div className="px-4 py-3 text-sm text-gray-500">:(</div>
          ) : (
            visibleProfessionals.map(p => {
              const isSelected = p.id === value;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => select(p.id)}
                  className={[
                    'w-full flex items-center gap-3 px-4 py-2.5 transition-colors text-left',
                    isSelected ? 'bg-primary/10' : 'hover:bg-dark-200',
                  ].join(' ')}
                >
                  <div className="w-7 h-7 rounded-full bg-gradient-to-br from-primary to-yellow-600 flex items-center justify-center text-black text-xs font-normal shrink-0">
                    {getInicial(p.name)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className={`text-sm truncate uppercase ${isSelected ? 'text-primary' : 'text-white'}`}>{p.name}</div>
                    {p.occupation && (
                      <div className="text-[11px] text-gray-500 truncate">{p.occupation}</div>
                    )}
                  </div>
                  {isSelected && <CheckIcon className="w-4 h-4 text-primary shrink-0" />}
                </button>
              );
            })
          )}
        </FloatingPopover>
      )}
    </div>
  );
}
