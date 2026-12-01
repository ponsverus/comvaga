import { serveShowcase } from '../server/publicSeo.js';

export default function handler(req, res) {
  return serveShowcase(req, res);
}
