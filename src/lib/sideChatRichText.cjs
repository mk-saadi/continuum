'use strict';
// Recover only complete, valid standalone rich JSON; leave prose and fenced code alone.
function normalizeSideChatRichText(text) {
  if(typeof text!=='string')return text;
  const lines=text.split('\n');let fenced=false;
  for(let i=0;i<lines.length;i++){
    if(/^\s*(```|~~~)/.test(lines[i])){fenced=!fenced;continue;}
    if(fenced)continue;
    const match=/^\s*json:(chart|cards|flow|timeline|callout|choices):?\s*(\{.*)$/.exec(lines[i]);
    if(!match)continue;
    let json=match[2];
    for(let end=i;end<lines.length;end++){
      if(end>i)json+='\n'+lines[end];
      try{const value=JSON.parse(json);if(!value||Array.isArray(value)||typeof value!=='object')break;
        lines.splice(i,end-i+1,'```json:'+match[1],json,'```');i+=2;break;
      }catch{/* Wait for a complete object; invalid content stays ordinary text. */}
    }
  }
  return lines.join('\n');
}
module.exports={normalizeSideChatRichText};
