import { createElement as h } from 'react';
import MarqueeAnnouncementBar from '../../../shared/ui/announcements/MarqueeAnnouncementBar.js';

export default function ShowcaseAnnouncementBar({ announcement, preview = false }) {
  const text = String(announcement || '').trim() || 'Comvaga';

  if (preview) {
    return h('div', {
      className: 'relative flex h-10 items-center justify-center overflow-hidden bg-primary',
    }, h('span', { className: 'text-black font-normal text-sm uppercase text-center whitespace-nowrap mx-4' }, text));
  }

  return h(MarqueeAnnouncementBar, {
    className: 'bg-primary',
    repeat: 20,
    distributed: true,
    deferRepetition: true,
    accessibleText: text,
    renderItem: () => [
      h('span', { key: 'text', className: 'text-black font-normal text-sm uppercase mx-4' }, text),
      h('span', { key: 'separator', className: 'text-black text-sm', 'aria-hidden': true }, '•'),
    ],
  });
}
