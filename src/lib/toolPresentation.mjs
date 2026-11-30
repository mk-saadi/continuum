export function parsedResult(step) {
  if (typeof step?.result !== 'string') return step?.result;
  try { return JSON.parse(step.result); } catch { return step.result; }
}

// Bounded LCS distinguishes unchanged context from actual additions/removals.
export function compareLines(oldLines, newLines, oldStart = null, newStart = null) {
  const n = oldLines.length, m = newLines.length;
  if (n * m > 250000) return [
    ...oldLines.map((text, i) => ({ type:'removed', text, oldLine:oldStart == null ? null : oldStart+i })),
    ...newLines.map((text, i) => ({ type:'added', text, newLine:newStart == null ? null : newStart+i })),
  ];
  const table = Array.from({length:n+1}, () => new Uint16Array(m+1));
  for (let i=n-1;i>=0;i--) for(let j=m-1;j>=0;j--) table[i][j] = oldLines[i] === newLines[j] ? table[i+1][j+1]+1 : Math.max(table[i+1][j],table[i][j+1]);
  const rows=[]; let i=0,j=0;
  while(i<n || j<m) {
    if(i<n && j<m && oldLines[i] === newLines[j]) { rows.push({type:'context',text:oldLines[i],oldLine:oldStart==null?null:oldStart+i,newLine:newStart==null?null:newStart+j});i++;j++; }
    else if(i<n && (j===m || table[i+1][j]>=table[i][j+1])) {rows.push({type:'removed',text:oldLines[i],oldLine:oldStart==null?null:oldStart+i});i++;}
    else {rows.push({type:'added',text:newLines[j],newLine:newStart==null?null:newStart+j});j++;}
  }
  return rows;
}
export function editPreviews(step) {
  const result=parsedResult(step);
  if(Array.isArray(result?.edit_previews)) return result.edit_previews.map(file => ({...file, confirmed:true, rows:(file.hunks??[]).flatMap(h=>compareLines(h.oldLines,h.newLines,h.oldStart,h.newStart))}));
  if (typeof step?.args?.patch === 'string') return patchPreviews(step.args.patch);
  const edits=Array.isArray(step?.args?.edits)?step.args.edits:[step?.args];
  return edits.filter(e=>typeof e?.old_str==='string' && typeof e?.new_str==='string').map(e=>({path:e.relative_path,confirmed:false,truncated:e.old_str.length+e.new_str.length>32000 || e.old_str.split('\n').length>200 || e.new_str.split('\n').length>200,rows:numberExcerptRows(compareLines(e.old_str ? e.old_str.slice(0,16000).split('\n').slice(0,200) : [],e.new_str ? e.new_str.slice(0,16000).split('\n').slice(0,200) : []))}));
}
export function searchGroups(step) {
  const result=parsedResult(step);
  if(!Array.isArray(result?.matches)) return null;
  const groups=new Map();
  for(const match of result.matches) {
    if(typeof match.file_path!=='string' || typeof match.snippet!=='string') continue;
    if(!groups.has(match.file_path)) groups.set(match.file_path,[]);
    groups.get(match.file_path).push(match);
  }
  return [...groups].map(([path,matches])=>({path,matches}));
}

function patchPreviews(patch) {
 const files=[]; let file=null, oldLine=null, newLine=null;
 const lines=patch.slice(0,32000).split('\n');
 for(const line of lines) {
  if(line.startsWith('--- ')) {oldLine=newLine=null;continue;}
  if(line.startsWith('+++ ')) {file={path:line.slice(4).replace(/^b\//,''),confirmed:false,truncated:patch.length>32000,rows:[]};files.push(file);oldLine=newLine=null;continue;}
  const hunk=line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
  if(hunk) {oldLine=Number(hunk[1]);newLine=Number(hunk[2]);continue;}
  if(!file || oldLine===null || newLine===null || file.rows.length>=400) {if(file && file.rows.length>=400)file.truncated=true;continue;}
  if(line[0]==='-')file.rows.push({type:'removed',text:line.slice(1),oldLine:oldLine++});
  else if(line[0]==='+')file.rows.push({type:'added',text:line.slice(1),newLine:newLine++});
  else if(line[0]===' ')file.rows.push({type:'context',text:line.slice(1),oldLine:oldLine++,newLine:newLine++});
 }
 return files;
}

function numberExcerptRows(rows) {
 let oldLine=1,newLine=1;
 return rows.map(row=>{
  const excerptLine=row.type==='added'?newLine:oldLine;
  if(row.type!=='added')oldLine++;
  if(row.type!=='removed')newLine++;
  return {...row,excerptLine};
 });
}

export function isJsonText(value) {
 if (typeof value !== 'string' || !value.trim()) return false;
 try { JSON.parse(value); return true; } catch { return false; }
}

export function webToolView(step) {
 if (!/(web[_-]?search|search[_-]?web|get[_-]?single[_-]?web[_-]?page|fetch[_-]?(?:web[_-]?)?page)/i.test(step?.toolName ?? '')) return null;
 if(step.status==='error' || step.error) return null;
 let value=parsedResult(step);
 if(value?.success===false || value?.isError) return null;
 if(value?.structuredContent) value=value.structuredContent;
 if(Array.isArray(value?.content)) {
   const text=value.content.filter(b=>b?.type==='text').map(b=>b.text).join('\n\n');
   try {value=JSON.parse(text);}catch {return {type:'text',text};}
 }
 if(Array.isArray(value?.results)) return {type:'search',results:value.results,query:value.query,truncated:value.truncated===true,message:value.message};
 if(typeof value==='string') return {type:'text',text:value};
 if(typeof value?.text==='string' || typeof value?.content==='string') return {type:'text',text:value.text ?? value.content};
 if(value && typeof value==='object') return {type:'json',value};
 return null;
}
