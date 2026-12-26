import { purgeShowcaseCache } from '../server/showcaseCache.js';

export default function handler(req, res) {
  return purgeShowcaseCache(req, res);
}
