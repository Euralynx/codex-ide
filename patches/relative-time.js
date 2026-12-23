const chatTimeReact=n("PsLZ"),chatTimeTooltip=n("i2sC").m;
function CODEX_SENT_TIME(props){
 if(props.weekdayFormat!=null)return (0,s.jsx)(originalSentTime,props);
 if(props.sentAtMs==null||!Number.isFinite(new Date(props.sentAtMs).getTime()))return null;
 return (0,s.jsx)(localChatTime,props);
}
const localChatExactFormat=new Intl.DateTimeFormat("en-US",{dateStyle:"long",timeStyle:"medium"});
function localChatTime({sentAtMs,nowMs,className}){
 const date=new Date(sentAtMs),stamp=date.getTime();
 const [tick,setTick]=chatTimeReact.useState(()=>Date.now());
 const elapsed=Math.max(0,(nowMs??tick)-stamp);
 const minute=60000,hour=60*minute,day=24*hour;
 const unit=elapsed<hour?minute:elapsed<day?hour:day;
 chatTimeReact.useEffect(()=>{
  if(nowMs!=null)return;
  const next=stamp+(Math.floor(elapsed/unit)+1)*unit;
  const timer=setTimeout(()=>setTick(Date.now()),Math.max(1,Math.min(day,next-Date.now()+20)));
  return ()=>clearTimeout(timer);
 },[stamp,unit,elapsed,nowMs]);
 const count=Math.floor(elapsed/unit);
 const name=unit===minute?"minute":unit===hour?"hour":"day";
 const label=elapsed<minute?"Just now":count+" "+name+(count===1?"":"s")+" ago";
 const shortLabel=elapsed<minute?label:count+name[0]+" ago";
 const exact=localChatExactFormat.format(date).replace(/\s+/g," ");
 return (0,s.jsx)(chatTimeTooltip,{
  content:(0,s.jsx)("span",{children:exact}),
  children:(0,s.jsx)("time",{
   "data-markdown-copy":"exclude","data-chat-relative-time":"",
   className:n("on57").A("text-xs text-tertiary whitespace-nowrap",className),
   dateTime:date.toISOString(),"aria-label":label+", "+exact,children:shortLabel
  })
 });
}
