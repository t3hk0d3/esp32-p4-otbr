// Page search: which pages a typed query finds, and in what order.

import type { NavGroup, NavItem } from './nav';

/**
 * The pages that match `query`, case-insensitively: a label prefix first, then a label substring, then a keyword or
 * group match (the group's name, or the group's name and the label, as in "thread network"), each in NAV order. An
 * empty or whitespace query gives every page.
 */
export function searchPages(query: string, nav: NavGroup[]): NavItem[] {
  const q = query.trim().toLowerCase();
  if (q === '') return nav.flatMap((g) => g.items);
  const prefix: NavItem[] = [];
  const substring: NavItem[] = [];
  const other: NavItem[] = [];
  for (const group of nav) {
    const groupName = group.label?.toLowerCase() ?? null;
    for (const item of group.items) {
      const label = item.label.toLowerCase();
      if (label.startsWith(q)) prefix.push(item);
      else if (label.includes(q)) substring.push(item);
      else if (item.keywords.some((k) => k.includes(q))) other.push(item);
      else if (groupName !== null && `${groupName} ${label}`.includes(q)) other.push(item);
    }
  }
  return [...prefix, ...substring, ...other];
}
