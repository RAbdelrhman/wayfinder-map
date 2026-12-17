/*
  #392 fixtures and drawing helpers shared by every page in this canvas.
  In-memory only: no GitHub calls, no storage. Icon paths are copied from src/ui/icons.ts;
  "issue" and "t3" are new marks for where a standalone prototype's notes go.
*/
window.P392 = (() => {
  const esc = Kit.esc;

  Object.assign(Kit.icons, {
    home: '<path d="m3 10.5 9-7 9 7"/><path d="M5.5 9.2V20a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9.2"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    lens: '<circle cx="11" cy="11" r="6.4"/><path d="m20 20-4.4-4.4"/>',
    right: '<path d="m9 6 6 6-6 6"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    beaker: '<path d="M9.5 3h5"/><path d="M10.8 3v6.4L5.5 17.9A2 2 0 0 0 7.2 21h9.6a2 2 0 0 0 1.7-3.1L13.2 9.4V3"/><path d="M7.8 15h8.4"/>',
    map: '<path d="M14.1 5.55a2 2 0 0 0 1.8 0l3.65-1.83A1 1 0 0 1 21 4.62v12.76a1 1 0 0 1-.55.9l-4.55 2.27a2 2 0 0 1-1.8 0l-4.2-2.1a2 2 0 0 0-1.8 0l-3.65 1.83A1 1 0 0 1 3 19.38V6.62a1 1 0 0 1 .55-.9L8.1 3.45a2 2 0 0 1 1.8 0z"/><path d="M15 5.76v15"/><path d="M9 3.24v15"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    alert: '<path d="m12 3 9 16H3z"/><path d="M12 9v4M12 17h.01"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.9-3.5L3 10"/><path d="M3 4v6h6"/><path d="M4 13a8 8 0 0 0 14.9 3.5L21 14"/><path d="M21 20v-6h-6"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    back: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
    bolt: '<path d="M13 2 4.5 13.5H12L11 22l8.5-11.5H12z"/>',
    // New: an open issue (ring with a dot), for a prototype whose notes post to GitHub.
    issue: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>',
    list: '<path d="M4 6h.01"/><path d="M4 12h.01"/><path d="M4 18h.01"/><path d="M8.5 6H20"/><path d="M8.5 12H20"/><path d="M8.5 18H20"/>',
    grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  });

  const REPOS = [
    { name: 'RAbdelrhman/wayfinder-map', mono: 'WM', fg: '#2f6fd0', bg: 'rgba(96, 165, 250, 0.18)', maps: [{ n: 205, t: 'Canvas prototypes everywhere', ring: [6, 2, 3, 1] }, { n: 288, t: 'Archive maps', ring: [9, 0, 0, 0] }] },
    { name: 'RAbdelrhman/field-notes', mono: 'FN', fg: '#0f8a6a', bg: 'rgba(52, 211, 153, 0.18)', maps: [{ n: 12, t: 'Offline first', ring: [2, 1, 2, 2] }] },
    { name: 'RAbdelrhman/kestrel-api', mono: 'KA', fg: '#b4571d', bg: 'rgba(251, 146, 60, 0.18)', maps: [{ n: 4, t: 'Public API v2', ring: [1, 1, 4, 3] }] },
  ];

  /** Standalone prototypes: no map owns them. `issue` is the connected GitHub issue, or null. */
  const PROTOS = [
    { id: 'p1', repo: 'RAbdelrhman/wayfinder-map', title: 'Onboarding checklist for new map owners', issue: 418, updated: '2 hours ago', when: 2, options: 3, pages: 2, hue: 214, shape: 'cols' },
    { id: 'p2', repo: 'RAbdelrhman/field-notes', title: 'Reading list layout', issue: null, updated: '5 hours ago', when: 5, options: 2, pages: 1, hue: 160, shape: 'cards' },
    { id: 'p3', repo: 'RAbdelrhman/wayfinder-map', title: 'Compact ticket inspector', issue: null, updated: 'yesterday', when: 26, options: 2, pages: 1, hue: 260, shape: 'split' },
    { id: 'p4', repo: 'RAbdelrhman/field-notes', title: 'Offline sync banner', issue: 27, updated: '2 days ago', when: 50, options: 3, pages: 1, hue: 40, shape: 'rows' },
    { id: 'p5', repo: 'RAbdelrhman/wayfinder-map', title: 'Release notes page', issue: 405, updated: '3 days ago', when: 75, options: 2, pages: 1, hue: 330, shape: 'cards' },
    { id: 'p6', repo: 'RAbdelrhman/kestrel-api', title: 'API key settings page', issue: null, updated: '6 days ago', when: 150, options: 4, pages: 2, hue: 20, shape: 'split' },
  ];

  const repoOf = (name) => REPOS.find((r) => r.name === name);
  const short = (name) => name.split('/')[1];
  const icon = (name) => Kit.icon(name);
  const protoOf = (id) => PROTOS.find((p) => p.id === id) ?? null;
  const byRecent = () => [...PROTOS].sort((a, b) => a.when - b.when);
  const grouped = () => REPOS.map((r) => ({ repo: r, protos: PROTOS.filter((p) => p.repo === r.name) })).filter((g) => g.protos.length > 0);

  /** chrome.ts repoIconHtml: the deterministic monogram badge. */
  function repoIcon(name, size = 'sm') {
    const r = repoOf(name) ?? REPOS[0];
    return `<span class="repo-icon-badge${size === 'sm' ? ' is-sm' : size === 'lg' ? ' is-lg' : ''}" aria-hidden="true"><span class="repo-monogram"><svg viewBox="0 0 16 16" class="repo-monogram-svg" aria-hidden="true"><rect width="16" height="16" rx="4" fill="${r.bg}"/><text x="8" y="10.8" text-anchor="middle" fill="${r.fg}" font-family="ui-monospace, Consolas, monospace" font-size="8.25" font-weight="700" textLength="12" lengthAdjust="spacingAndGlyphs">${esc(r.mono)}</text></svg></span></span>`;
  }

  /** chrome.ts miniRing: done, claimed, frontier, blocked. */
  function miniRing(counts) {
    const vars = ['--state-done', '--state-claimed', '--state-frontier', '--state-blocked'];
    const total = counts.reduce((a, b) => a + b, 0);
    const r = 6.5;
    const circ = 2 * Math.PI * r;
    let off = 0;
    const arcs = counts.map((c, i) => {
      if (!c) return '';
      const len = (c / total) * circ;
      const gap = c === total ? 0 : 1.5;
      const arc = `<circle cx="8" cy="8" r="${r}" fill="none" stroke="var(${vars[i]})" stroke-width="3" stroke-dasharray="${Math.max(0, len - gap)} ${circ}" stroke-dashoffset="${-off}"/>`;
      off += len;
      return arc;
    }).join('');
    return `<span class="mini-ring" aria-hidden="true"><svg viewBox="0 0 16 16" width="16" height="16">${arcs}</svg></span>`;
  }

  /** Where this prototype's notes go, as a word with an icon (never colour alone). */
  const destText = (p) => (p.issue === null ? 'T3 Code only' : `#${p.issue}`);
  const destLong = (p) => (p.issue === null ? 'Notes go to the T3 Code thread only' : `Notes post to GitHub issue #${p.issue}`);
  function destTag(p, extra = '') {
    return p.issue === null
      ? `<span class="p392-dest is-t3${extra}" title="No GitHub issue: notes go to the T3 Code thread only">${icon('bolt')}<span>T3 only</span></span>`
      : `<span class="p392-dest is-gh${extra}" title="Notes post to GitHub issue #${p.issue}">${icon('issue')}<span>#${p.issue}</span></span>`;
  }

  /** A small drawing of the prototype's board, in tokens so it follows the theme. */
  function poster(p, cls = '') {
    const frames = {
      cols: '<i style="left:6%;top:18%;width:27%;height:62%"></i><i style="left:37%;top:18%;width:27%;height:62%"></i><i style="left:68%;top:18%;width:27%;height:62%"></i>',
      cards: '<i style="left:6%;top:16%;width:41%;height:34%"></i><i style="left:53%;top:16%;width:41%;height:34%"></i><i style="left:6%;top:56%;width:41%;height:30%"></i><i style="left:53%;top:56%;width:41%;height:30%"></i>',
      split: '<i style="left:6%;top:18%;width:55%;height:66%"></i><i style="left:66%;top:18%;width:28%;height:30%"></i><i style="left:66%;top:54%;width:28%;height:30%"></i>',
      rows: '<i style="left:8%;top:16%;width:84%;height:20%"></i><i style="left:8%;top:42%;width:84%;height:20%"></i><i style="left:8%;top:68%;width:84%;height:20%"></i>',
    }[p.shape];
    return `<span class="p392-poster ${cls}" style="--h:${p.hue}" aria-hidden="true"><b></b>${frames}</span>`;
  }

  function bones(n, widths = ['72%', '58%', '66%']) {
    return Array.from({ length: n }, (_, i) => `<span class="p392-bone" style="width:${widths[i % widths.length]}"></span>`).join('');
  }

  return { REPOS, PROTOS, repoOf, short, protoOf, byRecent, grouped, repoIcon, miniRing, destText, destLong, destTag, poster, bones, icon, esc };
})();
