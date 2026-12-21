import { computedFrame, isolatedCanvasHtml, numberedFiles, numberedImage, relativeAsset } from './package';

export type CanvasAssets = Record<string, { text?: string; base64?: string; mime: string }>;
export const assetMime = (path: string): string => ({ html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' })[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

/** Makes repository resources self-contained so the WebView needs no filesystem or network access. */
export function embeddedCanvas(assets: CanvasAssets, board: string, src: string, theme: 'light' | 'dark'): string {
  const ancestors = new Set<string>();
  const resolve = (from: string, value: string, depth: number): string | null => {
    const path = relativeAsset(from, value);
    const asset = path ? assets[path] : null;
    if (!asset || !path || depth > 5 || ancestors.has(path)) return null;
    if (asset.mime === 'text/html') return document(path, new URL(value, 'https://canvas.invalid/').search, depth + 1);
    if (asset.mime === 'text/css' && asset.text !== undefined) return `data:text/css;charset=utf-8,${encodeURIComponent(css(path, asset.text, depth + 1))}`;
    return asset.base64 !== undefined ? `data:${asset.mime};base64,${asset.base64}`
      : `data:${asset.mime};charset=utf-8,${encodeURIComponent(asset.text ?? '')}`;
  };
  const css = (path: string, text: string, depth: number): string => text
    .replace(/url\(\s*(["']?)([^)'"\s]+)\1\s*\)/gi, (original: string, _quote: string, value: string) => {
      const target = resolve(path, value, depth); return target ? `url("${target}")` : original;
    }).replace(/@import\s+(["'])([^"']+)\1/g, (original: string, _quote: string, value: string) => {
      const target = resolve(path, value, depth); return target ? `@import url("${target}")` : original;
    });
  const script = (path: string, text: string, depth: number): string => text
    .replace(/(["'])([^"'\r\n]+\.(?:html?|css|svg|png|jpe?g|webp|gif)(?:[?#][^"'\r\n]*)?)\1/gi,
      (original: string, _quote: string, value: string) => {
        if (value.includes('${')) return original;
        const target = resolve(path, value, depth);
        return target ? JSON.stringify(target) : original;
      })
    // Keep computed query parameters in the authored template. Encoding the
    // expressions into the data URL would freeze every preview at its default.
    .replace(computedFrame,
      (original: string, start: string, file: string) => {
        const target = resolve(path, file, depth);
        return target ? start + target.replace(/'/g, '%27') + '&' : original;
      })
    .replace(numberedImage, (original: string, attr: string, prefix: string, variable: string, suffix: string) => {
      const sources: Record<string, string> = {};
      for (const number of numberedFiles(path, prefix, suffix, Object.keys(assets)).keys()) {
        const target = resolve(path, prefix + number + suffix, depth);
        if (target) sources[number] = target;
      }
      return Object.keys(sources).length ? attr + '${(' + JSON.stringify(sources) + ')[' + variable + ']}' : original;
    });
  const document = (path: string, search: string, depth: number): string => {
    if (depth > 5 || assets[path]?.text === undefined) throw new Error('The canvas contains an unsupported nested option.');
    ancestors.add(path);
    let html = isolatedCanvasHtml(assets[path].text);
    html = html.replace(/<script\b([^>]*?)\bsrc\s*=\s*(["'])([^"']+)\2([^>]*)>\s*<\/script\s*>/gi,
      (_original: string, before: string, _quote: string, value: string, after: string) => {
        const target = relativeAsset(path, value), code = target ? assets[target]?.text : undefined;
        if (!target || code === undefined) return '';
        return `<script${before}${after}>${script(target, code, depth).replace(/<\/script/gi, '<\\/script')}</script>`;
      });
    html = html.replace(/<link\b[^>]*\bhref\s*=\s*(["'])([^"']+)\1[^>]*>/gi,
      (original: string, _quote: string, value: string) => {
        const target = relativeAsset(path, value), content = target ? assets[target]?.text : undefined;
        return target && content !== undefined && /\.css$/i.test(target) ? `<style>${css(target, content, depth).replace(/<\/style/gi, '<\\/style')}</style>` : original;
      });
    html = html.replace(/\b(src|href)\s*=\s*(["'])([^"']+)\2/gi,
      (original: string, attribute: string, _quote: string, value: string) => {
        const target = resolve(path, value, depth); return target ? `${attribute}="${target.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"` : original;
      });
    ancestors.delete(path);
    const params = new URLSearchParams(search);
    params.set('theme', theme);
    // The query remains visible through location.search; its payload tail is an inert HTML comment.
    return `data:text/html;charset=utf-8,${encodeURIComponent(html + '<script>' + pickingScript + '</script>' + '<!--')}?${params.toString()}`;
  };
  const path = relativeAsset(board, src);
  if (!path) throw new Error('Invalid canvas option.');
  return document(path, new URL(src, 'https://canvas.invalid/').search, 0);
}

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
