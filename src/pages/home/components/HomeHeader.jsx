import { Link } from 'react-router';
import HomeAnnouncementBar from './HomeAnnouncementBar';

export default function HomeHeader({
  SearchBoxComponent,
  searchOpen,
  setSearchOpen,
  searchTerm,
  setSearchTerm,
  searchResults,
  setSearchResults,
  searching,
  searchFailed,
}) {
  return (
    <>
      <HomeAnnouncementBar />

      <header className="absolute top-20 left-0 w-full z-40 bg-transparent border-none">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="relative flex items-center justify-center h-16 sm:h-20">
            <Link to="/" className="flex flex-col items-center justify-center gap-1">
              <img
                src="/comvaga-logo.png"
                alt="Comvaga"
                className="h-15 w-auto object-contain sm:h-17"
              />
              <span className="uppercase text-2xl sm:text-3xl font-black">Comvaga</span>
            </Link>
            <div className="absolute right-0 top-[40%] -translate-y-1/2">
              <SearchBoxComponent
                searchOpen={searchOpen}
                setSearchOpen={setSearchOpen}
                searchTerm={searchTerm}
                setSearchTerm={setSearchTerm}
                searchResults={searchResults}
                setSearchResults={setSearchResults}
                searching={searching}
                searchFailed={searchFailed}
              />
            </div>
          </div>
        </div>
      </header>
    </>
  );
}
