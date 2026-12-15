import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import HomePublicPreview from './pages/home/components/HomePublicPreview.jsx';
import BlogRoutes from './pages/blog/BlogRoutes.jsx';

export function renderHome(appReviews) {
  return renderToString(
    <MemoryRouter initialEntries={['/']}>
      <HomePublicPreview appReviews={appReviews} />
    </MemoryRouter>
  );
}

export function renderBlog(path) {
  return renderToString(
    <MemoryRouter initialEntries={[path]}>
      <BlogRoutes />
    </MemoryRouter>
  );
}
