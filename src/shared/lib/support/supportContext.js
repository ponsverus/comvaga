import { createContext, useContext } from 'react';
import { SUPPORT_HREF } from './support.js';

export const SupportHrefContext = createContext(SUPPORT_HREF);

export function useSupportHref() {
  return useContext(SupportHrefContext);
}
