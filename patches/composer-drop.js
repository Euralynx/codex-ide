
/* Local Codex file drop */
(0,p.useEffect)(()=>{
 const view=rv.view,win=view.dom.ownerDocument.defaultView;
 let highlight,timer,marked;
 function clearMark(){
  win.clearTimeout(timer);
  highlight?.cancel();
  highlight=marked=undefined;
 }
 function handleCodexDrop(event){
  const msg=event.data;
  if(msg?.type!=="local-codex-file-drop-v1"||!Array.isArray(msg.paths))return;
  // Cursor hides window.parent after initializing the webview API.
  if(!event.isTrusted||event.origin!==win.origin||!event.source||event.source===win)return;
  if(win.parent&&event.source!==win.parent)return;
  const surface=view.dom.closest("[data-composer-surface-variant]")||view.dom.closest("[data-codex-composer-root]")||view.dom;
  const target=win.document.elementFromPoint(msg.x*win.innerWidth,msg.y*win.innerHeight);
  if(!view.dom.isConnected||!view.editable||!surface.contains(target)){clearMark();return}
  if(!msg.drop){
   if(marked!==surface){
    clearMark();
    marked=surface;
    highlight=surface.animate([{outline:"2px solid var(--vscode-focusBorder, #488bdf)",outlineOffset:"-2px"}],{duration:1,fill:"forwards"});
   }
   win.clearTimeout(timer);
   timer=win.setTimeout(clearMark,450);
   return;
  }
  clearMark();
  const base=typeof ia==="string"?ia.replaceAll("\\","/").replace(/\/+$/,"")+"/":"";
  for(const fsPath of msg.paths){
   if(typeof fsPath!=="string"||!/^(?:[a-z]:[\\/]|\\\\)/i.test(fsPath))continue;
   const full=fsPath.replaceAll("\\","/"),label=full.split("/").pop();
   if(!label)continue;
   const path=base&&full.toLowerCase().startsWith(base.toLowerCase())?full.slice(base.length):full;
   const node=view.state.schema.nodes.atMention;
   if(node&&typeof rv.insertMentionNodeInRange==="function"){
    const pos=view.state.selection.to;
    rv.insertMentionNodeInRange(node,{label,path,fsPath},pos,pos,true,false,undefined,false);
   }else dH([{label,path:full,fsPath}]);
  }
  view.focus();
 }
 win.addEventListener("message",handleCodexDrop);
 return ()=>{clearMark();win.removeEventListener("message",handleCodexDrop)};
},[rv,rv.view.dom,ia,dH]);
