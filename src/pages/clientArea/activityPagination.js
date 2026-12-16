export const PAGE_SIZE = 50;

export const getVisiblePageRows = (rows, limit = PAGE_SIZE) => (rows || []).slice(0, limit);
export const getHasMoreRows = (rows, limit = PAGE_SIZE) => (rows || []).length > limit;

export const mergeById = (current, incoming) => {
  const seen = new Set();
  return [...current, ...incoming].filter(item => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
};
