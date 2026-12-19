import { useLayoutEffect } from 'react';
import {
  autoUpdate, flip, FloatingFocusManager, FloatingPortal, offset, shift, size,
  useDismiss, useFloating, useInteractions, useRole,
} from '@floating-ui/react';

const EDGE_PADDING = 8;

export default function FloatingPopover({ anchorRef, onClose, id, labelledBy, className, children }) {
  const { refs: { setReference, setFloating }, floatingStyles, context, isPositioned } = useFloating({
    open: true,
    onOpenChange: (open) => { if (!open) onClose(); },
    placement: 'bottom-end',
    strategy: 'fixed',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(8),
      flip({ padding: EDGE_PADDING }),
      shift({ padding: EDGE_PADDING, crossAxis: true }),
      size({
        padding: EDGE_PADDING,
        apply({ availableWidth, availableHeight, elements }) {
          Object.assign(elements.floating.style, {
            maxWidth: `${Math.max(0, availableWidth)}px`,
            maxHeight: `${Math.max(0, availableHeight)}px`,
          });
        },
      }),
    ],
  });
  const dismiss = useDismiss(context, { outsidePressEvent: 'pointerdown' });
  const role = useRole(context, { role: 'dialog' });
  const { getFloatingProps } = useInteractions([dismiss, role]);

  useLayoutEffect(() => {
    setReference(anchorRef.current);
  }, [anchorRef, setReference]);

  return (
    <FloatingPortal>
      <FloatingFocusManager context={context} modal={false} initialFocus={-1}>
        <div
          ref={setFloating}
          tabIndex={-1}
          {...getFloatingProps({ id, 'aria-labelledby': labelledBy })}
          className={`z-[60] overflow-y-auto overscroll-contain ${className}`}
          style={{ ...floatingStyles, visibility: isPositioned ? 'visible' : 'hidden' }}
        >
          {children}
        </div>
      </FloatingFocusManager>
    </FloatingPortal>
  );
}
