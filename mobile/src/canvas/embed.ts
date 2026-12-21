import { canvasPolicy, computedFrame, directoryAssets, isolatedCanvasHtml, numberedFiles, numberedImage, relativeAsset } from './package';

export type CanvasAssets = Record<string, { text?: string; base64?: string; mime: string }>;
export const assetMime = (path: string): string => ({ html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' })[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

export type CanvasFile = { path: string; mime: string; text?: string; base64?: string };
/** Everything one option frame can load. Documents and text files refer to
 * `files` by token, so each asset is carried once however often it is used. */
export type CanvasBundle = {
  theme: 'light' | 'dark';
  docs: string[];
  paths: string[];
  boots: string[];
  pages: Record<string, number>;
  files: CanvasFile[];
  index: Record<string, number>;
};
/** `src` is a small bootstrap URL. The frame asks its parent for `bundle`. */
export type CanvasFrame = { src: string; bundle: CanvasBundle };

/** Makes repository resources self-contained so the WebView needs no filesystem or network access.
 * Chromium refuses URLs over 2 MiB, so documents travel by postMessage rather than inside the URL. */
export function embeddedCanvas(assets: CanvasAssets, board: string, src: string, theme: 'light' | 'dark'): CanvasFrame {
  const bundle: CanvasBundle = { theme, docs: [], paths: [], boots: [], pages: {}, files: [], index: {} };
  const known = Object.keys(assets);
  const file = (path: string, make: () => CanvasFile): number => {
    const existing = bundle.index[path];
    if (existing !== undefined) return existing;
    const index = bundle.files.length;
    // Register first: a stylesheet that imports itself resolves to its own token.
    bundle.index[path] = index;
    bundle.files.push({ path, mime: '' });
    bundle.files[index] = make();
    return index;
  };
  const token = (index: number) => `wf-asset:${index};`;
  const frame = (key: number, value: string) => {
    const params = new URLSearchParams(new URL(value, 'https://canvas.invalid/').search);
    params.set('theme', theme);
    return `${bundle.boots[key]}?${params.toString()}`;
  };
  // Runtime-built paths resolve in the frame against `index`, so carry the folders they name.
  const folders = (from: string, text: string) => {
    for (const path of directoryAssets(from, text, known)) {
      const asset = assets[path];
      if (asset) file(path, () => ({ path, ...asset }));
    }
  };
  const resolve = (from: string, value: string): string | null => {
    const path = relativeAsset(from, value);
    const asset = path ? assets[path] : undefined;
    if (!path || !asset) return null;
    if (asset.mime === 'text/html') {
      const key = document(path);
      return key === null ? null : frame(key, value);
    }
    const text = asset.text;
    if (asset.mime === 'text/css' && text !== undefined) return token(file(path, () => ({ path, mime: asset.mime, text: css(path, text) })));
    return token(file(path, () => ({ path, ...asset })));
  };
  const css = (path: string, text: string): string => text
    .replace(/url\(\s*(["']?)([^)'"\s]+)\1\s*\)/gi, (original: string, _quote: string, value: string) => {
      const target = resolve(path, value); return target ? `url("${target}")` : original;
    }).replace(/@import\s+(["'])([^"']+)\1/g, (original: string, _quote: string, value: string) => {
      const target = resolve(path, value); return target ? `@import url("${target}")` : original;
    });
  // The browser resolves a path a script builds against the page that runs it, not the script file.
  const script = (path: string, text: string, page: string): string => {
    folders(page, text);
    return text
      .replace(/(["'])([^"'\r\n]+\.(?:html?|css|svg|png|jpe?g|webp|gif)(?:[?#][^"'\r\n]*)?)\1/gi,
        (original: string, quote: string, value: string) => {
          if (value.includes('${')) return original;
          const target = resolve(path, value);
          // Keep the matched quote: it may sit inside a string that uses the other one.
          return target ? quote + target + quote : original;
        })
      // Keep computed query parameters in the authored template. Encoding the
      // expressions into the frame URL would freeze every preview at its default.
      .replace(computedFrame,
        (original: string, start: string, file: string) => {
          const target = resolve(path, file);
          return target ? start + target.replace(/'/g, '%27') + '&' : original;
        })
      .replace(numberedImage, (original: string, attr: string, prefix: string, variable: string, suffix: string) => {
        const sources: Record<string, string> = {};
        for (const number of numberedFiles(path, prefix, suffix, known).keys()) {
          const target = resolve(path, prefix + number + suffix);
          if (target) sources[number] = target;
        }
        return Object.keys(sources).length ? attr + '${(' + JSON.stringify(sources) + ')[' + variable + ']}' : original;
      });
  };
  const document = (path: string): number | null => {
    const existing = bundle.pages[path];
    if (existing !== undefined) return existing;
    const text = assets[path]?.text;
    if (text === undefined) return null;
    // Register first so pages that link to each other share one document.
    const key = bundle.docs.length;
    bundle.pages[path] = key;
    bundle.paths.push(path);
    // No apostrophes: the URL may land in a single-quoted attribute.
    bundle.boots.push(`data:text/html;charset=utf-8,${encodeURIComponent(bootstrap(key)).replace(/'/g, '%27')}`);
    bundle.docs.push('');
    let html = isolatedCanvasHtml(text);
    folders(path, html);
    html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi, (original: string, attributes: string, code: string) => {
      const source = /\bsrc\s*=\s*(["'])([^"']+)\1/i.exec(attributes);
      if (!source) return /\btype\s*=\s*["']?(?!(?:text|application)\/(?:java|ecma)script|module)\w/i.test(attributes)
        ? original : `<script${attributes}>${script(path, code, path)}</script>`;
      const target = relativeAsset(path, source[2] ?? ''), external = target ? assets[target]?.text : undefined;
      if (!target || external === undefined) return '';
      return `<script${attributes.replace(source[0], '')}>${script(target, external, path).replace(/<\/script/gi, '<\\/script')}</script>`;
    });
    html = html.replace(/<link\b[^>]*\bhref\s*=\s*(["'])([^"']+)\1[^>]*>/gi,
      (original: string, _quote: string, value: string) => {
        const target = relativeAsset(path, value), content = target ? assets[target]?.text : undefined;
        return target && content !== undefined && /\.css$/i.test(target) ? `<style>${css(target, content).replace(/<\/style/gi, '<\\/style')}</style>` : original;
      });
    html = html.replace(/\b(src|href)\s*=\s*(["'])([^"']+)\2/gi,
      (original: string, attribute: string, _quote: string, value: string) => {
        const target = resolve(path, value); return target ? `${attribute}="${target.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"` : original;
      });
    bundle.docs[key] = html + '<script>' + pickingScript + '</script>';
    return key;
  };
  const path = relativeAsset(board, src);
  if (!path) throw new Error('Invalid canvas option.');
  const key = document(path);
  if (key === null) throw new Error(`The saved canvas is missing ${path}.`);
  return { src: frame(key, src), bundle };
}

/** The frame's own document: ask the parent for the bundle, then write the real page in place.
 * The URL stays the same, so the board still reads its options from `location.search`. */
export function bootstrap(key: number): string {
  // The query appended to a data URL lands in the body: end inside an inert comment.
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${canvasPolicy}"><script>`
    + frameRuntime.replace('__KEY__', String(key)) + '</script></head></html><!--';
}

// Runs in the sandboxed frame. Literal JS survives Hermes bytecode and Metro minification.
const frameRuntime = String.raw`
(() => {
  const key = __KEY__;
  const token = () => /wf-asset:(\d+);/g;
  const asset = /\.(?:html?|css|js|svg|png|jpe?g|webp|gif|ico|woff2?|ttf|otf)(?:[?#]|$)/i;
  let done = false, bundle, pages, index, badge;
  const urls = [], busy = new Set(), missing = [];
  function fail(text) {
    document.open();
    document.write('<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;padding:24px;font:16px/1.5 system-ui,sans-serif;background:#fff4f2;color:#7a1712"><p role="alert"></p></body>');
    document.close();
    document.querySelector('p').textContent = text;
    parent.postMessage({ kind: 'wf-ready', error: text }, '*');
  }
  function ask() { parent.postMessage({ kind: 'wf-need', key }, '*'); }
  // Back off: each answer copies the bundle's text, so don't queue many while the parent starts.
  let wait = 200, retry = setTimeout(function again() { ask(); retry = setTimeout(again, wait *= 2); }, wait);
  const late = setTimeout(() => {
    if (done) return;
    done = true; clearTimeout(retry);
    fail('Wayfinder couldn\u2019t open this frame: the viewer never sent its files.');
  }, 20000);
  function url(i) {
    if (urls[i] !== undefined) return urls[i];
    const f = bundle.files[i];
    if (!f || busy.has(i)) return '';
    busy.add(i);
    let blob;
    if (f.blob instanceof Blob) blob = f.blob;
    else if (typeof f.base64 === 'string') {
      const s = atob(f.base64), bytes = new Uint8Array(s.length);
      for (let j = 0; j < s.length; j++) bytes[j] = s.charCodeAt(j);
      blob = new Blob([bytes], { type: f.mime });
    } else blob = new Blob([String(f.text || '').replace(token(), (_, n) => url(+n))], { type: f.mime });
    busy.delete(i);
    return urls[i] = URL.createObjectURL(blob);
  }
  // null: not a package path. undefined: a package path this frame doesn't have.
  function resolve(value) {
    value = String(value).trim();
    if (!value || /^(?:[a-z][a-z\d+.-]*:|[?#/])/i.test(value)) return null;
    let at, path;
    try {
      at = new URL(value, 'https://canvas.invalid/' + bundle.paths[key]);
      path = decodeURIComponent(at.pathname.slice(1));
    } catch { return null; }
    if (at.origin !== 'https://canvas.invalid') return null;
    if (pages.has(path)) {
      const query = new URLSearchParams(at.search);
      query.set('theme', bundle.theme);
      return bundle.boots[pages.get(path)] + '?' + query;
    }
    if (index.has(path)) return url(index.get(path));
    return asset.test(value) ? undefined : null;
  }
  function miss(value) {
    if (missing.includes(value)) return;
    missing.push(value);
    if (!badge) {
      badge = document.createElement('div');
      badge.setAttribute('role', 'status');
      badge.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483646;max-width:calc(100% - 16px);box-sizing:border-box;padding:6px 10px;border-radius:6px;background:#7a1712;color:#fff;font:12px/1.4 system-ui,sans-serif;pointer-events:none;overflow-wrap:anywhere';
    }
    badge.textContent = 'Not saved on this phone: ' + missing[0] + (missing.length > 1 ? ' and ' + (missing.length - 1) + ' more' : '');
    // Outside <body>, so saved feedback selectors keep their positions.
    if (!badge.isConnected) document.documentElement.append(badge);
  }
  const cssUrl = /url\(\s*(['"]?)([^'")\s]+)\1\s*\)/gi;
  function styles(text) {
    return text.replace(cssUrl, (original, _quote, value) => {
      const target = resolve(value);
      if (target === undefined) miss(value);
      return target ? 'url("' + target + '")' : original;
    });
  }
  function fix(el) {
    if (el.nodeType !== 1 || el === badge || el.localName === 'script') return;
    for (const name of ['src', 'srcset', 'poster', 'href', 'xlink:href', 'style']) {
      const value = el.getAttribute(name);
      if (value === null) continue;
      let next = value;
      if (name === 'style') next = styles(value);
      else if (name === 'srcset') next = value.split(',').map(part => {
        const m = /^(\s*)(\S+)(.*)$/.exec(part);
        const target = m && resolve(m[2]);
        if (m && target === undefined) miss(m[2]);
        return target ? m[1] + target + m[3] : part;
      }).join(',');
      else {
        const target = resolve(value);
        // A link to a missing page is not a broken image: only flag what loads.
        if (target === undefined && (!name.endsWith('href') || /^(?:link|image|use)$/.test(el.localName))) miss(value);
        if (target) next = target;
      }
      if (next !== value) el.setAttribute(name, next);
    }
    if (el.localName === 'style') {
      const text = el.textContent, next = styles(text);
      if (next !== text) el.textContent = next;
    }
  }
  function install() {
    pages = new Map(Object.entries(bundle.pages));
    index = new Map(Object.entries(bundle.index));
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes') fix(record.target);
        else if (record.type === 'characterData') {
          if (record.target.parentNode?.localName === 'style') fix(record.target.parentNode);
        } else for (const node of record.addedNodes) {
          if (node.nodeType === 1) { fix(node); node.querySelectorAll('*').forEach(fix); }
          else if (node.parentNode?.localName === 'style') fix(node.parentNode);
        }
      }
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['src', 'srcset', 'poster', 'href', 'xlink:href', 'style'] });
    // Nested frames ask this document, which holds the same bundle.
    addEventListener('message', e => {
      const m = e.data;
      if (!m || m.kind !== 'wf-need' || !e.source || e.source === parent || e.source === window) return;
      e.source.postMessage({ kind: 'wf-doc', key: m.key, bundle }, '*');
    });
  }
  addEventListener('message', e => {
    const m = e.data;
    if (done || e.source !== parent || !m || m.kind !== 'wf-doc' || m.key !== key) return;
    done = true; clearTimeout(retry); clearTimeout(late);
    bundle = m.bundle;
    const html = bundle && Array.isArray(bundle.docs) ? bundle.docs[key] : undefined;
    if (typeof html !== 'string') return fail('Wayfinder couldn\u2019t open this frame: its page isn\u2019t in the saved canvas.');
    let page;
    try { page = html.replace(token(), (_, n) => url(+n)); }
    catch (error) { return fail('Wayfinder couldn\u2019t open this frame: ' + (error && error.message || error)); }
    // open() clears listeners, so install after it and before the page's own scripts run.
    document.open();
    install();
    document.write(page);
    document.close();
    parent.postMessage({ kind: 'wf-ready' }, '*');
  });
  ask();
})();
`;

// Literal JS survives Hermes bytecode and Metro minification (Function.toString does not).
const pickingScript = String.raw`
(() => {
  const controls = 'button,a,label,summary,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch]';
  function pick(start) {
    if (!start || start.matches('input,textarea,select')) return start;
    let svg;
    for (let n=start; n && n.localName!=='foreignObject'; n=n.parentElement)
      if (n.localName==='svg') svg=n;
    if (svg) {
      const box=svg.getBoundingClientRect();
      if ((box.width<=64 && box.height<=64) || svg.matches('[role=img],[aria-label],[aria-labelledby]') || svg.querySelector(':scope > title')) start=svg;
    }
    const control=start.closest(controls);
    for(let n=start; control && n!==control; n=n.parentElement)
      if(!/^(inline|contents)/.test(getComputedStyle(n).display)) return start;
    return control || start;
  }
  function selector(el) {
    const parts=[];
    for(let n=el; n && n!==document.documentElement; n=n.parentElement) {
      if(n.id && document.querySelectorAll('#'+CSS.escape(n.id)).length===1) {
        parts.unshift('#'+CSS.escape(n.id)); break;
      }
      const peers=Array.from(n.parentElement.children).filter(p=>p.localName===n.localName && p.namespaceURI===n.namespaceURI);
      parts.unshift(CSS.escape(n.localName)+(peers.length>1 ? ':nth-of-type('+(peers.indexOf(n)+1)+')' : ''));
    }
    return parts.join(' > ');
  }
  function chain(el) {
    const items=[];
    let last;
    for(let n=el; n && n!==document.body && n!==document.documentElement && items.length<13; n=n.parentElement) {
      const box=n.getBoundingClientRect();
      if(!box.width || !box.height || (last && ['width','height','top','left'].every(k=>Math.abs(last[k]-box[k])<=1))) continue;
      const path=selector(n);
      if(path.length>2000) continue;
      const by=(n.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' ').trim();
      const name=n.getAttribute('aria-label') || by || n.labels?.[0]?.textContent || n.getAttribute('placeholder') ||
        n.getAttribute('alt') || n.getAttribute('title') || n.textContent.trim() || n.localName;
      items.push({name:name.replace(/\s+/g,' ').trim().slice(0,96)||n.localName,path:[path]});
      last=box;
    }
    return items;
  }
  let pending, marks=[], outlines=[], queued=false;
  function draw() {
    queued=false;
    outlines.forEach(({el,line})=>{
      const box=el.getBoundingClientRect();
      Object.assign(line.style,{left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px',
        display:box.width && box.height ? 'block':'none'});
    });
  }
  function queue() { if(!queued && outlines.length){queued=true;requestAnimationFrame(draw)} }
  const observer=new ResizeObserver(queue);
  function render() {
    observer.disconnect();
    outlines.forEach(o=>o.line.remove());
    outlines=[];
    const children=new Map(Array.from(document.querySelectorAll('iframe'),f=>[f,[]]));
    for(const mark of marks) {
      let el;
      try { el=document.querySelector(mark.path[0]); } catch { continue; }
      if(!el) continue;
      if(mark.path.length>1) {
        children.get(el)?.push({path:mark.path.slice(1),active:mark.active});
        continue;
      }
      const line=document.createElement('div');
      line.style.cssText='position:fixed;pointer-events:none;z-index:2147483647;box-sizing:border-box;outline:3px solid '+(mark.active?'#0085ff':'#ed8d00');
      document.documentElement.append(line);
      outlines.push({el,line});
      observer.observe(el);
    }
    children.forEach((items,f)=>f.contentWindow?.postMessage({kind:'wf-marks',items},'*'));
    draw();
  }
  addEventListener('scroll',queue,true);
  addEventListener('resize',queue);
  addEventListener('load',e=>{if(e.target instanceof HTMLIFrameElement)render()},true);
  addEventListener('message',e=>{
    const m=e.data;
    if(!m) return;
    if(e.source!==parent) {
      if(m.kind==='wf-ready'){render();return}
      if(!pending || e.source!==pending.frame.contentWindow || m.kind!=='wf-hit' || m.id!==pending.id) return;
      const prefix=selector(pending.frame);
      const items=(Array.isArray(m.items)?m.items:[]).slice(0,13)
        .filter(i=>Array.isArray(i?.path) && i.path.length<6 && typeof i.name==='string' && i.name.length<=96)
        .map(i=>({name:i.name,path:[prefix,...i.path]}))
        .filter(i=>i.path.every(p=>typeof p==='string' && p.length && p.length<=2000) && i.path.join('').length<=4000);
      parent.postMessage({kind:'wf-hit',id:m.id,items:items.concat(chain(pending.frame)).slice(0,13)},'*');
      pending=null;
      return;
    }
    if(m.kind==='wf-marks'){marks=m.items;render();return}
    if(m.kind!=='wf-pick') return;
    const el=document.elementFromPoint(m.x,m.y);
    if(el instanceof HTMLIFrameElement && el.contentWindow) {
      const b=el.getBoundingClientRect(), css=getComputedStyle(el);
      const x=(m.x-b.left)*el.offsetWidth/b.width-el.clientLeft-parseFloat(css.paddingLeft);
      const y=(m.y-b.top)*el.offsetHeight/b.height-el.clientTop-parseFloat(css.paddingTop);
      if(x>=0 && y>=0 && x<el.clientWidth && y<el.clientHeight) {
        pending={frame:el,id:m.id};
        el.contentWindow.postMessage({kind:'wf-pick',id:m.id,x,y},'*');
        return;
      }
    }
    parent.postMessage({kind:'wf-hit',id:m.id,items:chain(pick(el))},'*');
  });
})();
`;
