import { createElement as h } from 'react';
import MarqueeAnnouncementBar from '../../../shared/ui/announcements/MarqueeAnnouncementBar.js';

export default function ShowcaseAnnouncementBar({ announcement }) {
  const text = String(announcement || '').trim() || 'Comvaga';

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
