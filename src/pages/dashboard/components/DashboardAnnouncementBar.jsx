import { Link } from 'react-router';
import MarqueeAnnouncementBar from '../../../shared/ui/announcements/MarqueeAnnouncementBar.js';

const linkClass = 'text-black font-normal text-sm uppercase hover:underline underline-offset-4 transition-all mx-4';

export default function DashboardAnnouncementBar({ businessSlug, supportHref }) {
  return (
    <MarqueeAnnouncementBar
      className="left-1/2 right-1/2 -mx-[50vw] mb-8 w-screen border-y border-yellow-300/50 bg-yellow-400"
      repeat={12}
      renderItem={(isCopy) => (
        <>
          <span className="text-black font-bold text-sm uppercase mx-4">Clique para ir</span>
          <span className="text-black mx-4">●</span>
          <Link to={'/v/' + businessSlug} target="_blank" tabIndex={isCopy ? -1 : undefined} className={linkClass}>Ver vitrine</Link>
          <span className="text-black mx-4">●</span>
          <a href={supportHref} target="_blank" rel="noreferrer" tabIndex={isCopy ? -1 : undefined} className={linkClass}>Suporte</a>
          <span className="text-black mx-4">●</span>
        </>
      )}
    />
  );
}
