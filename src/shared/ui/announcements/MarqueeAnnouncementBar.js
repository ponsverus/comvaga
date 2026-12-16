import { createElement as h } from 'react';

export default function MarqueeAnnouncementBar({
  className,
  repeat,
  renderItem,
  accessibleText,
  distributed = false,
}) {
  return h(
    'div',
    {
      className: ['marquee-announcement relative flex h-10 items-center overflow-hidden', className].filter(Boolean).join(' '),
      'data-distributed': distributed || undefined,
    },
    accessibleText && h('span', { className: 'sr-only' }, accessibleText),
    h(
      'div',
      { className: 'marquee-announcement-motion flex whitespace-nowrap' },
      [0, 1].map((track) => h(
        'div',
        {
          key: track,
          className: 'marquee-announcement-track flex shrink-0 items-center',
          'aria-hidden': Boolean(track || accessibleText) || undefined,
        },
        Array.from({ length: repeat }, (_, index) => {
          const isCopy = Boolean(track || index);
          return h(
            'div',
            { key: index, className: 'flex items-center', 'aria-hidden': isCopy || undefined },
            renderItem(isCopy),
          );
        }),
      )),
    ),
  );
}
