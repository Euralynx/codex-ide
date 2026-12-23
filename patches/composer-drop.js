// Keep native composer bindings at the call site.
function useCodexFiles(editor, cwd, events, fallback) {
 const react=n("PsLZ");
 // The native handler and the webview bridge can receive the same file object.
 const handledFiles=react.useRef(new WeakSet()).current;
 function mentionAttrs({fsPath,startLine,endLine}){
  if(typeof fsPath!=="string"||
     !/^(?:[a-z]:[\\/]|\\\\)/i.test(fsPath))return false;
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
  const base=typeof cwd==="string"?cwd.replaceAll("\\","/").replace(/\/+$/,"")+"/":"";
  const path=(base&&full.toLowerCase().startsWith(base.toLowerCase())?full.slice(base.length):full)+anchor;
  return {label,path,fsPath};
 }
 function insertCodexFiles(files){
  const view=editor.view;
  if(view.isDestroyed||!view.dom.isConnected||!view.editable)return false;
  const {state}=view,node=state.schema.nodes.atMention;
  if(!node)return false;
  const items=files.map(mentionAttrs).filter(Boolean);
  if(!items.length)return false;
  const pos=state.selection.to;
  if(items.length===1){
   if(typeof editor.insertMentionNodeInRange!=="function")return false;
   editor.insertMentionNodeInRange(node,items[0],pos,pos,true,false,undefined,false);
  }else{
   // Commit one fragment so Codex only renders and saves the finished draft once.
   const content=[],space=state.schema.text(" ");
   for(const item of items){
    if(content.length)content.push(space);
    content.push(node.create(item));
   }
   if(!/^\s/.test(state.selection.$to.nodeAfter?.text??""))content.push(space);
   const tr=state.tr.insert(pos,content);
   if(!tr.docChanged)return false;
   const end=tr.doc.resolve(tr.mapping.map(pos));
   tr.setSelection(state.selection.constructor.near(end));
   view.dispatch(tr);
  }
  return true;
 }
 events.o("add-context-file",editor.view.dom,event=>{
  const file=event.file;
  if(handledFiles.has(file))return;
  if(!file||!insertCodexFiles([file]))return fallback(event);
  handledFiles.add(file);
  editor.view.focus();
 });
 // Build the button before ProseMirror mounts the native mention. Appending it
 // afterwards causes Codex to reparse and recreate multi-mention paragraphs.
 react.useEffect(()=>{
  const view=editor.view,root=view.dom,doc=root.ownerDocument;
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
  const previous=view.props.nodeViews;
  const renderMention=view.nodeViews.atMention;
  function withRemoveButton(...args){
   const result=renderMention(...args);
   const mention=result?.dom;
   if(!mention?.matches?.(files)||!mention.getAttribute("at-mention-fs-path"))return result;
   const button=doc.createElement("button");
   button.type="button";
   button.contentEditable="false";
   button.setAttribute("data-codex-remove-file","");
   button.title="Remove "+mention.getAttribute("at-mention-label");
   button.setAttribute("aria-label",button.title);
   mention.append(button);
   return result;
  }
  if(typeof renderMention==="function"){
   view.setProps({nodeViews:{...previous,atMention:withRemoveButton}});
  }
  function openSelection(event){
   const mention=event.target.closest?.(files);
   if(!mention||!root.contains(mention))return;
   const path=mention.getAttribute("at-mention-fs-path");
   const match=/#L(\d+)(?:-L(\d+))?$/.exec(mention.getAttribute("at-mention-path"));
   if(!match||!path||!mention.getAttribute("at-mention-label").endsWith(":"+match[1]+(match[2]?"-"+match[2]:"")))return;
   // Use the same editor bridge as ordinary file mentions, with a 1-based line.
   const openIn=n("GaA7").y?.openIn, run=n("q77y").P;
   if(!openIn?.open||!run)return;
   event.preventDefault();
   event.stopPropagation();
   void run(openIn.open({path,line:Number(match[1]),cwd:null})).catch(()=>{});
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
   for(const name of events)root.removeEventListener(name,onButton,true);
   if(!view.isDestroyed&&view.props.nodeViews?.atMention===withRemoveButton){
    view.setProps({nodeViews:previous});
   }
   style.remove();
  };
 },[editor,editor.view.dom]);
 react.useEffect(()=>{
  const view=editor.view,win=view.dom.ownerDocument.defaultView;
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
    if(insertCodexFiles([file])){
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
   const files=msg.selection?[msg.selection]:msg.paths.map(fsPath=>({fsPath}));
   if(insertCodexFiles(files))view.focus();
  }
  win.addEventListener("message",handleCodexFile,true);
  return ()=>{clearMark();win.removeEventListener("message",handleCodexFile,true)};
 },[editor,editor.view.dom,cwd]);
}
