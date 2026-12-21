function nc(e){
 const {onFork:fork,forkDisabled:disabled,isForking:busy}=e;
 if(fork==null)return (0,a.jsx)(localOriginalTurnActions,e);
 const button=(0,a.jsx)(t$.$,{
  color:"ghost",size:"icon","aria-label":"Fork","aria-busy":busy||void 0,
  "data-codex-turn-fork":"true",disabled:disabled||busy,
  onContextMenu:event=>{event.preventDefault();event.stopPropagation()},
  onClick:event=>{
   event.stopPropagation();
   if(!disabled&&!busy)fork();
  },
  children:(0,a.jsx)(L.u,{icon:{16:ej.b,20:ej.U}})
 });
 return (0,a.jsx)(I.E,{children:(0,a.jsx)(l.m,{
  content:(0,a.jsx)("span",{children:"Fork"}),children:button
 })});
}
