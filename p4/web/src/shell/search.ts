// Page search: which pages a typed query finds, and in what order.

import type { NavGroup, NavItem } from './nav';

/**
 * The pages that match `query`, case-insensitively: a label prefix first, then a label substring, then a keyword
 * match, each in NAV order. An empty or whitespace query gives every page.
 */
export function searchPages(query: string, nav: NavGroup[]): NavItem[] {
  const items = nav.flatMap((g) => g.items);
  const q = query.trim().toLowerCase();
  if (q === '') return items;
  const prefix: NavItem[] = [];
  const substring: NavItem[] = [];
  const keyword: NavItem[] = [];
  for (const item of items) {
    const label = item.label.toLowerCase();
    if (label.startsWith(q)) prefix.push(item);
    else if (label.includes(q)) substring.push(item);
    else if (item.keywords.some((k) => k.includes(q))) keyword.push(item);
  }
  return [...prefix, ...substring, ...keyword];
}
