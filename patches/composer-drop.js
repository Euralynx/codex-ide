;
/* Codex IDE inline file references */
{
 // The native handler and the webview bridge can receive the same file object.
 const handledFiles=(0,p.useRef)(new WeakSet()).current;
 const insertCodexFile=({fsPath,startLine,endLine})=>{
  const view=rv.view;
  if(!view.dom.isConnected||!view.editable||typeof fsPath!=="string"||
     !/^(?:[a-z]:[\\/]|\\\\)/i.test(fsPath))return false;
  const node=view.state.schema.nodes.atMention;
  if(!node||typeof rv.insertMentionNodeInRange!=="function")return false;
  const full=fsPath.replaceAll("\\","/").replace(/\/+$/,"");
  const name=full.split("/").pop();
  if(!name)return false;
  let label=name,anchor="";
  if(startLine!=null||endLine!=null){
   const last=endLine??startLine;
   if(!Number.isSafeInteger(startLine)||startLine<1||!Number.isSafeInteger(last)||last<startLine)return false;
   // Keep fsPath usable by the editor. The label also survives absolute-path serialization.
   label+=":"+startLine+(last===startLine?"":"-"+last);
   anchor="#L"+startLine+(last===startLine?"":"-L"+last);
  }
  const base=typeof ia==="string"?ia.replaceAll("\\","/").replace(/\/+$/,"")+"/":"";
  const path=(base&&full.toLowerCase().startsWith(base.toLowerCase())?full.slice(base.length):full)+anchor;
  const pos=view.state.selection.to;
  rv.insertMentionNodeInRange(node,{label,path,fsPath},pos,pos,true,false,undefined,false);
  return true;
 };
 rt.o("add-context-file",rv.view.dom,event=>{
  const file=event.file;
  if(handledFiles.has(file))return;
  if(!file||!insertCodexFile(file))return e8(event);
  handledFiles.add(file);
  rv.view.focus();
 });
 // File mentions are atomic ProseMirror nodes. Keep the button out of the document model.
 (0,p.useEffect)(()=>{
  const view=rv.view,root=view.dom,doc=root.ownerDocument;
  const files="span[at-mention-fs-path][at-mention-label]";
  const selector="button[data-codex-remove-file]";
  const style=doc.createElement("style");
  style.textContent=`
   ${selector}{
    display:inline-flex;align-items:center;justify-content:center;position:relative;
    vertical-align:middle;width:16px;height:16px;margin:0 0 0 2px;padding:0;
    border:0;border-radius:var(--vscode-cornerRadius-small,3px);background:transparent;
    color:var(--vscode-descriptionForeground,currentColor);cursor:pointer;user-select:none
   }
   ${selector}::before,${selector}::after{
    content:"";position:absolute;width:11px;height:1px;background:currentColor;transform:rotate(45deg)
   }
   ${selector}::after{transform:rotate(-45deg)}
   ${selector}:hover{color:var(--vscode-foreground,currentColor);background:var(--vscode-toolbar-hoverBackground,#8883)}
   ${selector}:focus-visible{outline:1px solid var(--vscode-focusBorder,#488bdf);outline-offset:-1px}
   [contenteditable="false"].ProseMirror ${selector}{display:none}
  `;
  doc.head.append(style);
  function decorate(mention){
   if(!mention.getAttribute("at-mention-fs-path")||mention.querySelector(selector))return;
   const button=doc.createElement("button");
   button.type="button";
   button.contentEditable="false";
   button.setAttribute("data-codex-remove-file","");
   button.title="Remove "+mention.getAttribute("at-mention-label");
   button.setAttribute("aria-label",button.title);
   mention.append(button);
  }
  function addButtons(node){
   if(node.nodeType!==1)return;
   if(node.matches(files))decorate(node);
   node.querySelectorAll(files).forEach(decorate);
  }
  addButtons(root);
  const observer=new doc.defaultView.MutationObserver(records=>{
   for(const record of records)record.addedNodes.forEach(addButtons);
  });
  observer.observe(root,{childList:true,subtree:true});
  function openSelection(event){
   const mention=event.target.closest?.(files);
   if(!mention||!root.contains(mention))return;
   const path=mention.getAttribute("at-mention-fs-path");
   const match=/#L(\d+)(?:-L(\d+))?$/.exec(mention.getAttribute("at-mention-path"));
   if(!match||!path||!mention.getAttribute("at-mention-label").endsWith(":"+match[1]+(match[2]?"-"+match[2]:"")))return;
   // Use the same editor bridge as ordinary file mentions, with a 1-based line.
   if(typeof tv==="undefined"||!tv?.y?.openIn?.open||typeof uN==="undefined"||!uN?.P)return;
   event.preventDefault();
   event.stopPropagation();
   void uN.P(tv.y.openIn.open({path,line:Number(match[1]),cwd:null})).catch(()=>{});
  }
  function onButton(event){
   const button=event.target.closest?.(selector);
   if(!button){
    if(event.type==="click")openSelection(event);
    return;
   }
   if(event.type.startsWith("key")){
    if(event.key==="Enter"||event.key===" ")event.stopPropagation();
    return;
   }
   event.stopPropagation();
   event.preventDefault();
   if(event.type!=="click"||!view.editable||view.isDestroyed)return;
   const mention=button.closest(files);
   if(!mention||!root.contains(mention))return;
   const pos=view.posAtDOM(mention,0);
   if(pos<0)return;
   const node=view.state.doc.nodeAt(pos);
   if(node?.type!==view.state.schema.nodes.atMention||view.nodeDOM(pos)!==mention)return;
   view.dispatch(view.state.tr.delete(pos,pos+node.nodeSize));
   view.focus();
  }
  const events=["pointerdown","mousedown","click","keydown","keyup"];
  for(const name of events)root.addEventListener(name,onButton,true);
  return ()=>{
   observer.disconnect();
   for(const name of events)root.removeEventListener(name,onButton,true);
   root.querySelectorAll(selector).forEach(button=>button.remove());
   style.remove();
  };
 },[rv,rv.view.dom]);
 (0,p.useEffect)(()=>{
  const view=rv.view,win=view.dom.ownerDocument.defaultView;
  let highlight,timer,marked;
  function clearMark(){
   win.clearTimeout(timer);
   highlight?.cancel();
   highlight=marked=undefined;
  }
  function handleCodexFile(event){
   const msg=event.data;
   const file=msg?.type==="add-context-file"?msg.file:null;
   if(file){
    if(handledFiles.has(file)||!file.fsPath)return;
   }else if(msg?.type!=="local-codex-file-drop-v1"||!Array.isArray(msg.paths))return;
   if(!event.isTrusted||event.origin!==win.origin||!event.source||event.source===win)return;
   // VS Code sets parent to self. Verify the host's actual child frame instead.
   if(win.parent===win){
    try{
     if(!Array.from(event.source.frames).includes(win))return;
    }catch{return}
   }else if(win.parent&&event.source!==win.parent)return;
   if(file){
    // The Explorer took keyboard focus. Only target a visible, active composer.
    if(!view.editable||!view.dom.isConnected||!view.dom.getClientRects().length||
       view.dom.closest("[inert],[data-codex-inactive-chat-pane]"))return;
    const focused=win.document.activeElement?.closest("[data-codex-composer-root]");
    if(focused&&!focused.contains(view.dom))return;
    if(insertCodexFile(file)){
     handledFiles.add(file);
     view.focus();
    }
    return;
   }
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
   if(msg.selection){
    if(!insertCodexFile(msg.selection))return;
   }else{
    for(const fsPath of msg.paths)insertCodexFile({fsPath});
   }
   view.focus();
  }
  win.addEventListener("message",handleCodexFile,true);
  return ()=>{clearMark();win.removeEventListener("message",handleCodexFile,true)};
 },[rv,rv.view.dom,ia]);
}
