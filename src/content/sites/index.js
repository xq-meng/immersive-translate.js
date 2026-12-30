import {arxiv} from './arxiv.js';
import {github} from './github.js';
import {gitlab} from './gitlab.js';
import {openreview} from './openreview.js';
import {stitch} from './stitch.js';
import {BLOCK, EXCLUDED, EXTRA, allowed} from '../structure.js';

const sites = [openreview, arxiv, github, gitlab, stitch];

export function siteFor(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return sites.find(site => site.hosts.includes(host)) ??
    sites.find(site => site.meta && document.head?.querySelector(site.meta));
}

export function ruleFor(site, pathname) {
  return site?.pages.find(rule => rule.path.test(pathname));
}

// Some sites use inline elements for a whole abstract or review field.
export function closestBlock(el, rule) {
  return el.closest(rule?.include ? BLOCK + ',' + rule.include : BLOCK);
}

export function siteExcluded(el, rule) {
  if (!rule) return false;
  if (rule.exclude && el.closest(rule.exclude)) return true;
  const field = rule.field;
  const value = field && el.closest(field.value);
  if (!value) return false;
  const label = value.parentElement?.querySelector(':scope > ' + field.label);
  if (!label) return false;
  const name = label.textContent.replace(/[:：]\s*$/, '').trim().replace(/[_\s]+/g, ' ');
  return field.ignore.test(name);
}

// Explicit roots can live under a discussion or other layout that the general
// heuristic skips. Keep hard exclusions (forms, navigation, hidden text, etc.).
export function siteRegions(rule) {
  return [...document.querySelectorAll(rule.include)].filter(el =>
    !el.closest(EXCLUDED + ',' + EXTRA) && !siteExcluded(el, rule));
}

export function inSiteRegion(el, rule) {
  const root = el.closest(rule.include);
  return !!root && !root.closest(EXTRA) && !siteExcluded(el, rule) && allowed(el, root);
}
