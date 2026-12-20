import MarqueeAnnouncementBar from '../../../shared/ui/announcements/MarqueeAnnouncementBar.js';

const promotion = 'Sua agenda online em um só lugar';

export default function HomeAnnouncementBar() {
  return (
    <MarqueeAnnouncementBar
      className="z-50 w-full border-b border-yellow-300/50 bg-yellow-400"
      accessibleText={promotion}
      repeat={14}
      renderItem={() => (
        <>
          <span className="text-black font-normal text-sm uppercase mx-4">{promotion}</span>
          <span className="text-black mx-4">●</span>
          <span className="text-black font-normal text-sm uppercase mx-4">{promotion}</span>
          <span className="text-black mx-4">●</span>
        </>
      )}
    />
  );
}
