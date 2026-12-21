;
/* Local Codex file drop */
if(this.extension?.id?.value?.toLowerCase()==="openai.chatgpt"||this.providedViewType?.startsWith("chatgpt.")){
 const forwardCodexDrop=event=>{
  const data=event.dataTransfer,frame=this.element;
  if(!frame||!data||!event.isTrusted||!e.contains(event.target)||!this._content.html?.includes("348410.32c85a2267.js"))return;
  const types=Array.from(data.types,k=>k.toLowerCase());
  if(!types.includes("resourceurls")&&!types.includes("files"))return;
  const rect=frame.getBoundingClientRect();
  const x=(event.clientX-rect.left)/rect.width,y=(event.clientY-rect.top)/rect.height;
  if(!(x>=0&&x<1&&y>=0&&y<1))return;
  const drop=event.type==="drop";
  const paths=new Map();
  if(drop){
   const add=path=>{if(typeof path==="string"&&/^(?:[a-z]:[\\/]|\\\\)/i.test(path))paths.set(path.toLowerCase(),path)};
   try{
    const uris=JSON.parse(data.getData("resourceurls")||"[]");
    if(Array.isArray(uris))for(const raw of uris){
     if(typeof raw!=="string"||!/^file:\/\//i.test(raw))continue;
     const uri=De.parse(raw);
     if(uri.scheme==="file")add(uri.fsPath);
    }
   }catch{}
   if(!paths.size)for(const file of data.files){try{add(mie(file))}catch{}}
   this._stopBlockingIframeDragEvents();
   if(!paths.size)return;
  }
  event.preventDefault();
  event.stopPropagation();
  if(!drop)data.dropEffect="copy";
  void this.postMessage({type:"local-codex-file-drop-v1",x,y,drop,paths:[...paths.values()]});
 };
 for(const kind of ["dragenter","dragover","drop"])this._register(ii(t,kind,forwardCodexDrop,true));
}
