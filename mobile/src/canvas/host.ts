import type { CanvasFrame } from './embed';
import { canvasPolicy } from './package';

const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);

// Inside <script>: no tag can close early, and U+2028/2029 stay string escapes.
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')
  .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** The repository lives in an opaque sandbox, with untrusted hit results only.
 * The frame URL is a small bootstrap; the page and its files arrive by postMessage. */
export function canvasHost({ src, bundle }: CanvasFrame, width: number, height: number, theme: 'light' | 'dark'): string {
  if (!src.startsWith('data:text/html;charset=utf-8,') || src.length > 512 * 1024 || !Number.isFinite(width) || !Number.isFinite(height)
    || width < 1 || width > 10000 || height < 1 || height > 30000) throw new Error('Invalid canvas option.');
  const target = src;
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta http-equiv="Content-Security-Policy" content="${canvasPolicy}"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:${theme === 'dark' ? '#171717' : '#ededed'}}#stage{width:100%;height:100%;overflow:auto;touch-action:pan-x pan-y}#space{position:relative;min-width:100%;min-height:100%;display:flex;align-items:center;justify-content:center}iframe{border:0;transform-origin:top left;position:absolute;background:transparent}#failed:not([hidden]){position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;font:16px/1.5 system-ui,sans-serif;color:${theme === 'dark' ? '#ffb4a9' : '#7a1712'};text-align:center}</style></head><body><div id="stage"><div id="space"><iframe sandbox="allow-scripts" title="Prototype option" src="${escape(target)}" width="${width}" height="${height}"></iframe><div id="shield" hidden style="position:absolute;inset:0;z-index:1;touch-action:pan-x pan-y"></div></div></div><p id="failed" role="alert" hidden></p><script>
const bundle=${scriptJson(bundle)};
// Decode each file once. A posted Blob is shared, not copied, by every frame that asks.
for(const f of bundle.files)if(typeof f.base64==='string'){const s=atob(f.base64),b=new Uint8Array(s.length);for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i);f.blob=new Blob([b],{type:f.mime});delete f.base64}
const frame=document.querySelector('iframe'),space=document.querySelector('#space'),stage=document.querySelector('#stage');let scale=1,fit=1,manual=false;
function layout(){fit=Math.min(innerWidth/${width},innerHeight/${height},1);if(!manual)scale=fit;space.style.width=Math.max(innerWidth,${width}*scale)+'px';space.style.height=Math.max(innerHeight,${height}*scale)+'px';frame.style.transform='scale('+scale+')';frame.style.left=Math.max(0,(innerWidth-${width}*scale)/2)+'px';frame.style.top=Math.max(0,(innerHeight-${height}*scale)/2)+'px';send({kind:'zoom',scale})}
window.canvasZoom=function(value){if(value===0){manual=false;stage.scrollTo(0,0)}else{manual=true;scale=Math.max(fit,Math.min(3,scale*value))}layout()};addEventListener('resize',layout);layout();
const shield=document.querySelector('#shield');
function send(data){window.ReactNativeWebView?.postMessage(JSON.stringify(data))}
let id=0, pending=null;
let marks=[],ready=false;
window.canvasFeedback=function(select,items) {
  shield.hidden=!select; frame.style.pointerEvents=select?'none':'auto';
  if(!select)pending=null;
  marks=items;
  frame.contentWindow.postMessage({kind:'wf-marks',items},'*');
};
const late=setTimeout(()=>{if(ready)return;const failed=document.querySelector('#failed');failed.textContent='This option didn\u2019t load: its frame never started.';failed.hidden=false;frame.style.visibility='hidden'},25000);
let start=null;
shield.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null},{passive:true});
shield.addEventListener('touchcancel',()=>{start=null});
shield.addEventListener('touchend',e=>{
  const point=e.changedTouches[0];
  if(start && point && Math.hypot(point.clientX-start.clientX,point.clientY-start.clientY)<8)hit(point);
  start=null;
},{passive:true});
shield.addEventListener('click',e=>{if(!e.sourceCapabilities?.firesTouchEvents && e.pointerType!=='touch')hit(e)});
function hit(event){
  const box=frame.getBoundingClientRect();
  const x=(event.clientX-box.left)/scale, y=(event.clientY-box.top)/scale;
  pending=++id;
  frame.contentWindow.postMessage({kind:'wf-pick',id,x,y},'*');
}
addEventListener('message',event=>{
  const m=event.data;
  if(event.source===frame.contentWindow && m?.kind==='wf-need'){frame.contentWindow.postMessage({kind:'wf-doc',key:m.key,bundle},'*');return}
  // The page was written after the frame's load event: repeat the current marks.
  if(event.source===frame.contentWindow && m?.kind==='wf-ready'){ready=true;clearTimeout(late);document.querySelector('#failed').hidden=true;frame.style.visibility='';frame.contentWindow.postMessage({kind:'wf-marks',items:marks},'*');return}
  if(event.source!==frame.contentWindow || pending===null || m?.kind!=='wf-hit' || m.id!==pending || !Array.isArray(m.items))return;
  pending=null;
  send({kind:'hit',items:m.items.slice(0,13)});
});
</script></body></html>`;
}

export function allowedCanvasNavigation(url: string): boolean {
  return url === 'about:blank' || url === 'about:srcdoc' || url.startsWith('data:text/html;charset=utf-8,');
}
