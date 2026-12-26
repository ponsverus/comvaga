import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import PublicBusinessPreview from '../src/pages/showcase/components/PublicBusinessPreview.js';
import { PUBLIC_BUSINESS_DATA_ID, mapPublicBusinessProfile, publicBusinessSnapshot } from '../src/pages/showcase/publicBusinessPage.js';
import { BUSINESS_SCHEMA_ID, buildBusinessStructuredData } from '../src/pages/showcase/businessSeo.js';
import { serializePublicJson } from '../src/shared/lib/seo/structuredData.js';
import { NOT_FOUND_TITLE } from '../src/shared/lib/seo/notFoundSeo.js';
import {
  PUBLIC_ORIGIN, VALID_BUSINESS_SLUG,
  businessLogoUrl, buildBusinessMetadata, metadataEntries, resolveBusinessSeoImage,
} from '../src/shared/lib/seo/seoMetadata.js';
import { STATIC_SEO } from '../src/shared/lib/seo/staticSeo.js';
import { BLOG_POSTS } from '../src/pages/blog/posts/index.js';
import { buildBlogMetadata } from '../src/pages/blog/blogSeo.js';
import { showcaseCacheTag } from './showcaseCache.js';

const START = '<!-- seo:start -->';
const END = '<!-- seo:end -->';
export const PUBLIC_PAGE_SEO = Object.freeze({
  ...STATIC_SEO,
  ...Object.fromEntries(BLOG_POSTS.map((post) => [`/blog/${post.slug}`, Object.freeze(buildBlogMetadata(post))])),
});
const STATIC_PAGES = Object.keys(PUBLIC_PAGE_SEO);

export function escapeMarkup(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

export function renderSeoHtml(template, metadata, business = null, supabaseUrl = null, options = {}) {
  const start = template.indexOf(START);
  const end = template.indexOf(END, start);
  if (start < 0 || end < start) throw new Error('SEO markers missing in HTML template');
  const tags = [
    `<title>${escapeMarkup(metadata.title)}</title>`,
    ...(metadata.noindex ? [
      '<meta name="robots" content="noindex" data-comvaga-not-found="true" />',
    ] : [
      ...metadataEntries(metadata).map(([attribute, key, content]) =>
        `<meta ${attribute}="${key}" content="${escapeMarkup(content)}" />`),
      `<link rel="canonical" href="${escapeMarkup(metadata.canonical)}" />`,
    ]),
  ].join('\n    ');
  let html = template.slice(0, start) + START + '\n    ' + tags + '\n    ' + template.slice(end);
  if (business) {
    const root = '<div id="root"></div>';
    if (!html.includes(root)) throw new Error('Empty application root missing in HTML template');
    const snapshot = publicBusinessSnapshot(business, metadata.image, supabaseUrl);
    if (!snapshot) throw new Error('Invalid public business snapshot');
    const content = renderToString(createElement(PublicBusinessPreview, { business: snapshot }));
    const schema = buildBusinessStructuredData(snapshot, metadata.image);
    html = html.replace(root, () => `<div id="root">${content}</div>\n    <script id="${PUBLIC_BUSINESS_DATA_ID}" type="application/json">${serializePublicJson(snapshot)}</script>`);
    if (schema) html = html.replace('</head>', () => `    <script id="${BUSINESS_SCHEMA_ID}" type="application/ld+json">${serializePublicJson(schema)}</script>\n  </head>`);
  }
  if (options.jsonLd?.id && options.jsonLd.data) {
    html = html.replace('</head>', () => `    <script id="${escapeMarkup(options.jsonLd.id)}" type="application/ld+json">${serializePublicJson(options.jsonLd.data)}</script>\n  </head>`);
  }
  return html;
}

function seoProxyHeaders(req, scope, env = process.env) {
  if (!['public_seo', 'public_sitemap'].includes(scope)) throw new Error('Unsupported SEO scope');
  const secret = env.SEO_PROXY_SECRET;
  if (!secret) {
    if (env.VERCEL === '1') throw new Error('SEO_PROXY_SECRET configuration missing');
    return {};
  }
  if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('Invalid SEO proxy configuration');
  // Trust platform headers on Vercel, and the actual socket during local development.
  const ip = env.VERCEL === '1'
    ? req?.headers?.['x-vercel-forwarded-for'] || req?.headers?.['x-forwarded-for']
    : req?.socket?.remoteAddress;
  if (typeof ip !== 'string' || !isIP(ip)) throw new Error('Trusted visitor IP unavailable');
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret).update(`${scope}\n${timestamp}\n${ip}`).digest('hex');
  return { 'x-comvaga-seo-ip': ip, 'x-comvaga-seo-time': timestamp, 'x-comvaga-seo-signature': signature };
}

function createPublicRpc(env = process.env, fetcher = fetch, req) {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
  const key = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
  return async (name, params) => {
    if (!url || !key) throw new Error('Public Supabase configuration missing');
    const scope = { get_public_business_profile: 'public_seo', get_public_business_sitemap: 'public_sitemap' }[name];
    if (!scope) throw new Error('Unsupported public SEO RPC');
    const response = await fetcher(`${url.replace(/\/$/, '')}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: key,
        ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
        'Content-Type': 'application/json',
        ...seoProxyHeaders(req, scope, env),
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      const error = new Error(`Public SEO query failed: ${response.status}`);
      const body = await response.json().catch(() => null);
      error.rateLimited = response.status === 429 && body?.code === 'RATE_LIMIT_EXCEEDED';
      throw error;
    }
    return response.json();
  };
}

function send(req, res, status, type, content, ttl = 0) {
  res.statusCode = status;
  res.setHeader('Content-Type', `${type}; charset=utf-8`);
  res.setHeader('Cache-Control', ttl ? 'public, max-age=0, must-revalidate' : 'no-store');
  res.setHeader('Vercel-CDN-Cache-Control', ttl ? `public, max-age=${ttl}` : 'no-store');
  if (!ttl) res.setHeader('X-Robots-Tag', 'noindex');
  if (status === 503 || status === 429) res.setHeader('Retry-After', '60');
  res.end(req.method === 'HEAD' ? undefined : content);
}

function allowRead(req, res) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  res.setHeader('Allow', 'GET, HEAD');
  send(req, res, 405, 'text/plain', 'Method not allowed');
  return false;
}

function readApplicationHtml() {
  return readFile(resolve(process.cwd(), 'dist/app.html'), 'utf8');
}

async function serveShowcaseRecovery(req, res, error, options) {
  const status = error.rateLimited ? 429 : 503;
  try {
    const html = await (options.appTemplate || readApplicationHtml)();
    send(req, res, status, 'text/html', html);
  } catch (appError) {
    console.error('Public business application unavailable:', appError.message);
    send(req, res, status, 'text/plain', error.rateLimited
      ? 'Muitas consultas em pouco tempo. Aguarde um minuto e tente novamente.'
      : 'Página temporariamente indisponível. Tente novamente em instantes.');
  }
}

export async function serveNotFound(req, res, options = {}) {
  if (!allowRead(req, res)) return;
  try {
    const template = await (options.template || readApplicationHtml)();
    send(req, res, 404, 'text/html', renderSeoHtml(template, { title: NOT_FOUND_TITLE, noindex: true }));
  } catch (error) {
    console.error('Not-found page unavailable:', error.message);
    send(req, res, 503, 'text/plain', 'Página temporariamente indisponível. Tente novamente em instantes.');
  }
}

export async function serveShowcase(req, res, options = {}) {
  if (!allowRead(req, res)) return;
  const url = new URL(req.url, PUBLIC_ORIGIN);
  const requestedSlug = req.query?.slug ?? url.searchParams.get('slug') ?? url.pathname.split('/v/')[1];
  const slug = typeof requestedSlug === 'string' ? requestedSlug.toLowerCase() : null;
  if (!slug || !VALID_BUSINESS_SLUG.test(slug)) {
    await serveNotFound(req, res, options);
    return;
  }
  try {
    const rpc = options.rpc || createPublicRpc(options.env || process.env, fetch, req);
    const business = mapPublicBusinessProfile(await rpc('get_public_business_profile', { p_slug: slug }));
    if (!business) {
      await serveNotFound(req, res, options);
      return;
    }
    if (requestedSlug !== slug) {
      // Exclude the internal rewrite parameter so the canonical URL cannot redirect again.
      url.searchParams.delete('slug');
      res.setHeader('Location', `/v/${slug}${url.search}`);
      res.setHeader('Vercel-Cache-Tag', showcaseCacheTag(slug));
      send(req, res, 308, 'text/plain', 'Redirecionando para a página oficial da vitrine.', 300);
      return;
    }
    const env = options.env || process.env;
    const candidate = businessLogoUrl(business.logo_path, env.SUPABASE_URL || env.VITE_SUPABASE_URL);
    const image = await (options.resolveImage || resolveBusinessSeoImage)(candidate);
    const template = await (
      options.template ||
      (() => readFile(resolve(process.cwd(), 'dist/index.template.html'), 'utf8'))
    )();
    const html = renderSeoHtml(template, buildBusinessMetadata(business, [], image), business, env.SUPABASE_URL || env.VITE_SUPABASE_URL);
    res.setHeader('Vercel-Cache-Tag', showcaseCacheTag(slug));
    send(req, res, 200, 'text/html', html, 300);
  } catch (error) {
    console.error('Public business SEO unavailable:', error.message);
    await serveShowcaseRecovery(req, res, error, options);
  }
}

export async function serveSitemap(req, res, options = {}) {
  if (!allowRead(req, res)) return;
  const url = new URL(req.url, PUBLIC_ORIGIN);
  const rawPage = req.query?.page ?? url.searchParams.get('page') ?? url.pathname.match(/^\/sitemap-(\d+)\.xml$/)?.[1] ?? '0';
  if (typeof rawPage !== 'string' || !/^\d{1,9}$/.test(rawPage)) {
    send(req, res, 404, 'text/plain', 'Sitemap indisponível.');
    return;
  }
  try {
    const page = Number(rawPage);
    const result = await (options.rpc || createPublicRpc(options.env || process.env, fetch, req))('get_public_business_sitemap', { p_page: page });
    if (!result) {
      send(req, res, 404, 'text/plain', 'Sitemap indisponível.');
      return;
    }
    let xml;
    if (page === 0) {
      const count = Math.max(1, Math.ceil(result.total / 1000));
      if (count > 50000) throw new Error('Sitemap index capacity exceeded');
      const entries = Array.from({ length: count }, (_, index) =>
        `<sitemap><loc>${PUBLIC_ORIGIN}/sitemap-${index + 1}.xml</loc></sitemap>`).join('');
      xml = `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</sitemapindex>`;
    } else {
      const paths = [
        ...(page === 1 ? STATIC_PAGES : []),
        ...result.slugs.filter((slug) => VALID_BUSINESS_SLUG.test(slug)).map((slug) => `/v/${slug}`),
      ];
      xml = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) =>
        `<url><loc>${escapeMarkup(PUBLIC_ORIGIN + path)}</loc></url>`).join('')}</urlset>`;
    }
    send(req, res, 200, 'application/xml', '<?xml version="1.0" encoding="UTF-8"?>\n' + xml, 600);
  } catch (error) {
    console.error('Public sitemap unavailable:', error.message);
    send(req, res, error.rateLimited ? 429 : 503, 'text/plain', error.rateLimited
      ? 'Muitas consultas em pouco tempo. Aguarde um minuto e tente novamente.'
      : 'Sitemap temporariamente indisponível.');
  }
}
