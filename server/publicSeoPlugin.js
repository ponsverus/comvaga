import { readFile, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { loadEnv } from 'vite';
import { serveShowcase, serveSitemap, serveNotFound, escapeMarkup, renderSeoHtml } from './publicSeo.js';
import { DEFAULT_SEO_TITLE, DEFAULT_SEO_DESCRIPTION } from '../src/utils/seoMetadata.js';
import { STATIC_SEO } from '../src/utils/staticSeo.js';
import { getBlogPost } from '../src/data/blogPosts/index.js';
import { BLOG_SCHEMA_ID, buildBlogStructuredData } from '../src/utils/blogSeo.js';
import { HOME_SCHEMA_ID, buildHomeStructuredData } from '../src/utils/homeSeo.js';

export function publicSeoPlugin() {
  return {
    name: 'public-business-seo',
    enforce: 'post',
    transformIndexHtml(html) {
      return html
        .replaceAll('__COMVAGA_SEO_TITLE__', escapeMarkup(DEFAULT_SEO_TITLE))
        .replaceAll('__COMVAGA_SEO_DESCRIPTION__', escapeMarkup(DEFAULT_SEO_DESCRIPTION));
    },
    generateBundle(_options, bundle) {
      const index = bundle['index.html'];
      if (!index || index.type !== 'asset') throw new Error('HTML entry missing from build');
      const template = String(index.source);
      this.emitFile({ type: 'asset', fileName: 'app.html', source: template });
      for (const [path, metadata] of Object.entries(STATIC_SEO)) {
        const html = renderSeoHtml(template, metadata);
        if (path === '/') index.source = html;
        else this.emitFile({ type: 'asset', fileName: `${path.slice(1)}.html`, source: html });
      }
    },
    async configureServer(server) {
      const config = JSON.parse(await readFile(resolve(server.config.root, 'vercel.json'), 'utf8'));
      const spaSource = config.rewrites.find(({ destination }) => destination === '/app.html')?.source;
      if (!spaSource) throw new Error('SPA routes missing from Vercel configuration');
      const spaRoutes = new RegExp(`^${spaSource}/?$`);
      const publicRoot = resolve(server.config.root, 'public');
      const env = { ...process.env, ...loadEnv(server.config.mode, server.config.root, '') };
      const options = { env };
      server.middlewares.use(async (req, res, next) => {
        const path = new URL(req.url, 'http://localhost').pathname;
        if (Object.hasOwn(STATIC_SEO, path)) {
          const template = await server.transformIndexHtml(
            req.url, await readFile(resolve(server.config.root, 'index.html'), 'utf8'),
          );
          const post = path.startsWith('/blog/') ? getBlogPost(path.slice('/blog/'.length)) : null;
          let html = renderSeoHtml(template, STATIC_SEO[path], null, null, {
            jsonLd: path === '/'
              ? { id: HOME_SCHEMA_ID, data: buildHomeStructuredData(STATIC_SEO[path]) }
              : post ? { id: BLOG_SCHEMA_ID, data: buildBlogStructuredData(post) } : undefined,
          });
          if (path === '/blog' || post) {
            const renderer = await server.ssrLoadModule('/src/entry-server.jsx');
            html = html.replace('<div id="root"></div>', `<div id="root">${renderer.renderBlog(path)}</div>`);
          }
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(req.method === 'HEAD' ? undefined : html);
        } else if (/^\/v\/[^/]+$/.test(path)) {
          await serveShowcase(req, res, {
            ...options,
            template: async () => server.transformIndexHtml(
              req.url, await readFile(resolve(server.config.root, 'index.html'), 'utf8'),
            ),
          });
        } else if (/^\/sitemap(?:-\d+)?\.xml$/.test(path)) {
          await serveSitemap(req, res, options);
        } else if (path === '/api/not-found' || (
          req.headers.accept?.includes('text/html') && !spaRoutes.test(path)
          && !/^\/(?:@|src\/|node_modules\/|api\/)/.test(path)
        )) {
          let publicFile;
          try {
            publicFile = resolve(publicRoot, `.${decodeURIComponent(path)}`);
          } catch {
            publicFile = publicRoot;
          }
          if (publicFile.startsWith(publicRoot + sep)
            && await stat(publicFile).then((file) => file.isFile()).catch(() => false)) {
            next();
            return;
          }
          await serveNotFound(req, res, {
            template: async () => server.transformIndexHtml(
              req.url, await readFile(resolve(server.config.root, 'index.html'), 'utf8'),
            ),
          });
        } else next();
      });
    },
  };
}
