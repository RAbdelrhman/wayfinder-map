const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);

/** The repository lives in an opaque sandbox, with untrusted hit results only. */
export function canvasHost(document: string, width: number, height: number, theme: 'light' | 'dark'): string {
  if (!document.startsWith('data:text/html;charset=utf-8,') || !Number.isFinite(width) || !Number.isFinite(height)
    || width < 1 || width > 10000 || height < 1 || height > 30000) throw new Error('Invalid canvas option.');
  const target = document;
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' data:; font-src data:; frame-src data:; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:${theme === 'dark' ? '#171717' : '#ededed'}}#stage{width:100%;height:100%;overflow:auto;touch-action:pan-x pan-y}#space{position:relative;min-width:100%;min-height:100%;display:flex;align-items:center;justify-content:center}iframe{border:0;transform-origin:top left;position:absolute;background:transparent}</style></head><body><div id="stage"><div id="space"><iframe sandbox="allow-scripts" title="Prototype option" src="${escape(target)}" width="${width}" height="${height}"></iframe><div id="shield" hidden style="position:absolute;inset:0;z-index:1;touch-action:pan-x pan-y"></div></div></div><script>
const frame=document.querySelector('iframe'),space=document.querySelector('#space'),stage=document.querySelector('#stage');let scale=1,fit=1,manual=false;
function layout(){fit=Math.min(innerWidth/${width},innerHeight/${height},1);if(!manual)scale=fit;space.style.width=Math.max(innerWidth,${width}*scale)+'px';space.style.height=Math.max(innerHeight,${height}*scale)+'px';frame.style.transform='scale('+scale+')';frame.style.left=Math.max(0,(innerWidth-${width}*scale)/2)+'px';frame.style.top=Math.max(0,(innerHeight-${height}*scale)/2)+'px';send({kind:'zoom',scale})}
window.canvasZoom=function(value){if(value===0){manual=false;stage.scrollTo(0,0)}else{manual=true;scale=Math.max(fit,Math.min(3,scale*value))}layout()};addEventListener('resize',layout);layout();
const shield=document.querySelector('#shield');
function send(data){window.ReactNativeWebView?.postMessage(JSON.stringify(data))}
let id=0, pending=null;
window.canvasFeedback=function(select,items) {
  shield.hidden=!select; frame.style.pointerEvents=select?'none':'auto';
  if(!select)pending=null;
  frame.contentWindow.postMessage({kind:'wf-marks',items},'*');
};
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
  if(event.source!==frame.contentWindow || pending===null || m?.kind!=='wf-hit' || m.id!==pending || !Array.isArray(m.items))return;
  pending=null;
  send({kind:'hit',items:m.items.slice(0,13)});
});
</script></body></html>`;
}

export function allowedCanvasNavigation(url: string): boolean {
  return url === 'about:blank' || url === 'about:srcdoc' || url.startsWith('data:text/html;charset=utf-8,');
}
