import { alerts } from './messages/ptBR/alerts.js';

const listeners = new Set();

let activeItem = null;
let pendingItems = [];
const activeRetries = new Set();
let state = createSnapshot();

function createSnapshot() {
  if (!activeItem) {
    return { open: false, payload: null, hasNext: false, hasPrevious: false, isPaged: false };
  }

  if (activeItem.kind === 'messages') {
    const payload = activeItem.pages[activeItem.index];
    return {
      open: true,
      payload,
      hasNext: activeItem.index < activeItem.pages.length - 1,
      hasPrevious: activeItem.index > 0,
      isPaged: activeItem.pages.length > 1,
      isRetrying: activeRetries.has(payload.sequence),
    };
  }

  return {
    open: true,
    payload: activeItem.payload,
    hasNext: false,
    hasPrevious: false,
    isPaged: false,
  };
}

function publish(discarded = []) {
  const obsolete = removeFeedbackItems((item) => item.kind === 'messages'
    && item.pages.some(({ retry }) => retry?.isCurrent?.() === false));
  state = createSnapshot();
  listeners.forEach((listener) => listener(state));
  notifyDiscarded([...discarded, ...obsolete]);
}

function createItem(payload) {
  return payload?.type === 'message'
    ? { kind: 'messages', pages: [payload], index: 0 }
    : { kind: 'dialog', payload };
}

function getItemPresentation(item) {
  return item?.kind === 'messages' ? item.pages[0]?.presentation : item?.payload?.presentation;
}

function findMessageGroup(payload) {
  const matches = (item) => item?.kind === 'messages'
    && getItemPresentation(item) === payload.presentation
    && item.pages[0]?.sequence === payload.sequence;

  if (payload.sequence !== undefined) {
    return [activeItem, ...pendingItems].find(matches);
  }

  const adjacent = pendingItems.at(-1) ?? activeItem;
  return matches(adjacent) ? adjacent : null;
}

function repeatsLastPage(payload) {
  const lastPage = findMessageGroup(payload)?.pages.at(-1);
  const entries = Object.entries(payload);
  return lastPage && Object.keys(lastPage).length === entries.length
    && entries.every(([key, value]) => Object.hasOwn(lastPage, key) && Object.is(lastPage[key], value));
}

export function getFeedbackState() {
  return state;
}

export function enqueueFeedback(payload) {
  const item = createItem(payload);

  if (!activeItem) {
    activeItem = item;
  } else if (item.kind === 'messages') {
    const group = findMessageGroup(payload);
    if (group) group.pages.push(payload);
    else pendingItems.push(item);
  } else {
    pendingItems.push(item);
  }

  publish();
}

export async function retryFeedback(payload) {
  const { retry, sequence, presentation } = payload;
  if (!retry || activeRetries.has(sequence)) return;
  if (retry.isCurrent?.() === false) {
    publish();
    return;
  }

  activeRetries.add(sequence);
  publish();
  let result;
  try {
    result = await retry.run();
  } catch (error) {
    console.warn('Feedback retry failed:', error);
    result = false;
  } finally {
    activeRetries.delete(sequence);
  }

  if (result === null || retry.isCurrent?.() === false) {
    publish();
    return;
  }
  const isDisplayed = getFeedbackState().payload === payload;
  const succeeded = result === true;
  if (succeeded && !retry.success) {
    if (isDisplayed) dismissFeedback(true);
    else publish();
    return;
  }
  if (result === false && !retry.success && !retry.failure && isDisplayed) {
    publish();
    return;
  }

  const message = succeeded ? retry.success : {
    ...payload,
    ...(result === false ? retry.failure?.() : alerts.refresh_unconfirmed),
  };
  const nextPage = { ...message, sequence, presentation, type: 'message' };
  if (!succeeded && repeatsLastPage(nextPage)) {
    publish();
    return;
  }
  enqueueFeedback(nextPage);
}

export function navigateFeedback(direction) {
  if (activeItem?.kind !== 'messages') return;

  const lastIndex = activeItem.pages.length - 1;
  const nextIndex = direction === 'next'
    ? Math.min(activeItem.index + 1, lastIndex)
    : Math.max(activeItem.index - 1, 0);

  if (nextIndex === activeItem.index) return;
  activeItem.index = nextIndex;
  publish();
}

export function dismissFeedback(result) {
  if (!activeItem) return;

  const payload = activeItem.kind === 'messages'
    ? activeItem.pages[activeItem.index]
    : activeItem.payload;
  activeItem = pendingItems.shift() || null;
  publish();

  if (typeof payload?.__resolve === 'function') payload.__resolve(result);
  if (typeof payload?.onClose === 'function') payload.onClose();
}

export function subscribeFeedback(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function removeFeedbackItems(matches) {
  const discarded = [];
  const removeActive = activeItem && matches(activeItem);
  if (removeActive) discarded.push(activeItem);

  const survivors = pendingItems.filter((item) => {
    if (!matches(item)) return true;
    discarded.push(item);
    return false;
  });

  if (removeActive) activeItem = survivors.shift() || null;
  pendingItems = survivors;
  return discarded;
}

function notifyDiscarded(discarded) {
  for (const item of discarded) {
    const payloads = item.kind === 'messages' ? item.pages : [item.payload];
    for (const payload of payloads) {
      if (typeof payload?.__resolve === 'function') payload.__resolve(false);
      if (typeof payload?.onClose === 'function') payload.onClose();
    }
  }
}

export function discardFeedbackByPresentation(presentation) {
  if (!presentation) return;
  const discarded = removeFeedbackItems((item) => getItemPresentation(item) === presentation);
  if (discarded.length) publish(discarded);
}
