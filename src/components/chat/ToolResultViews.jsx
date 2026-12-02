import ToolContentActions from './ToolContentActions.jsx';
import LinkPopover from './LinkPopover.jsx';
import { isJsonText } from '../../lib/toolPresentation.mjs';
import React, { useMemo, useState, useEffect } from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { FiChevronDown, FiChevronUp } from 'react-icons/fi';
import { syntaxTheme } from '../../lib/syntaxTheme.mjs';
import { languageOfPath } from '../../lib/executionEvents.mjs';

export function EditPreview({ step, files }) {
 return <div className="tool-edit-previews">{files.map((file,index)=><section key={index} aria-label={`Changes in ${file.path}`}>
   <div className="tool-edit-heading"><span>{file.path}</span><span>{file.truncated && !file.rows.length ? "Preview shortened" : <><b className="tool-added-count">+{file.rows.filter(r=>r.type==='added').length}</b> <b className="tool-removed-count">−{file.rows.filter(r=>r.type==='removed').length}</b></>}</span></div>
   <div className="tool-diff-scroll"><div className="tool-diff-lines">{file.rows.map((row,i)=><div key={i} className={`tool-diff-line is-${row.type}`}>
     <span className="tool-diff-number">{(row.type==='added'?row.newLine:row.oldLine) ?? row.excerptLine}</span>
     <span className="tool-diff-sign">{row.type==='added'?'+':row.type==='removed'?'−':' '}</span>
     <SyntaxHighlighter language={languageOfPath(file.path)||'text'} style={syntaxTheme} PreTag="span" CodeTag="span" customStyle={{margin:0,padding:0,background:'transparent',font:'inherit',whiteSpace:'pre'}}>{row.text||' '}</SyntaxHighlighter>
   </div>)}</div></div>
   {file.truncated && <p className="tool-preview-note">Change preview shortened; inspect the file or recovery history for the full diff.</p>}
 </section>)}</div>;
}
function MatchText({text,query}) {
 const pieces=useMemo(()=>{
  if(!query || query.length>500)return [text];
  const escaped=query.split('|').filter(Boolean).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  return escaped?text.split(new RegExp(`(${escaped})`,'gi')):[text];
 },[text,query]);
 return pieces.map((part,i)=>i%2?<mark key={i}>{part}</mark>:part);
}
export function SearchPreview({step,groups}) {
 const [all,setAll]=useState(false);
 const [allFiles,setAllFiles]=useState(false);
 const visibleGroups=allFiles?groups:groups.slice(0,5);
 const FileArrow=allFiles?FiChevronUp:FiChevronDown;
 const total=groups.reduce((n,g)=>n+g.matches.length,0);
 return <section className="tool-search-preview" aria-label="Search results">
  {visibleGroups.map(group=><div key={group.path} className="tool-search-file"><p className="tool-search-path">{group.path} · {group.matches.length} {group.matches.length===1?'match':'matches'}</p>
    {(all?group.matches:group.matches.slice(0,4)).map((match,i)=><div className="tool-search-line" key={i}><span>{match.line_number}</span><SyntaxSnippet text={match.snippet} query={step.args?.query} path={group.path}/></div>)}
  </div>)}
  <ToolContentActions><footer>{groups.length>5 && <button type="button" className="cursor-pointer" aria-expanded={allFiles} onClick={()=>setAllFiles(!allFiles)}>{allFiles?'Show fewer files':`Show ${groups.length-5} more ${groups.length-5===1?'file':'files'}`} <FileArrow aria-hidden="true" className="inline"/></button>}{visibleGroups.some(g=>g.matches.length>4) && <button type="button" className="cursor-pointer" onClick={()=>setAll(!all)}>{all?'Show fewer matches':`Show all ${total} recorded matches`}</button>}<span>{total} recorded matches · {groups.length} files</span></footer></ToolContentActions>
 </section>;
}

function syntaxNode(node, key, query) {
 if (node.type === 'text') return <MatchText key={key} text={node.value} query={query}/>;
 const classes=node.properties?.className ?? [];
 const style=classes.reduce((all,name)=>({...all,...syntaxTheme[name]}),{...node.properties?.style});
 return React.createElement(node.tagName || 'span',{key,style},node.children?.map((child,i)=>syntaxNode(child,i,query)));
}
function SyntaxSnippet({text,query,path}) {
 return <SyntaxHighlighter language={languageOfPath(path)||'text'} style={syntaxTheme} PreTag="code" CodeTag="span" wrapLongLines codeTagProps={{style:{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}} customStyle={{margin:0,padding:0,background:'transparent',font:'inherit',whiteSpace:'pre-wrap',overflowWrap:'anywhere'}} renderer={({rows})=>rows.map((row,i)=>syntaxNode(row,i,query))}>{text}</SyntaxHighlighter>;
}
// Bound both tokenization work and mounted DOM; every page remains accessible.
function PagedText({text, language, numbered = false, className = '', ...props}) {
 const pages = useMemo(() => {
  const result = [];
  let start = 0, line = 1;
  while (start < text.length) {
   let end = start, count = 0;
   while (end < text.length && end - start < 16000 && count < 200) {
    if (text[end++] === '\n') count++;
   }
   result.push({start, end, line});
   line += count;
   start = end;
  }
  return result.length ? result : [{start:0,end:0,line:1}];
 }, [text]);
 const [selectedPage, setSelectedPage] = useState(0);
 useEffect(() => setSelectedPage(0), [text]);
 const index = Math.min(selectedPage, pages.length-1);
 const page = pages[index];
 return <div>
  {language ? <SyntaxHighlighter {...props} language={language} style={syntaxTheme} className={className} showLineNumbers={numbered} startingLineNumber={page.line} wrapLongLines customStyle={{margin:0,background:'transparent',maxHeight:360,overflow:'auto',fontSize:'11px',lineHeight:'1.7'}} lineNumberStyle={{color:'var(--text-muted)',minWidth:'3em'}}>{text.slice(page.start,page.end)}</SyntaxHighlighter>
   : <pre {...props} className={className}>{text.slice(page.start,page.end)}</pre>}
  {pages.length > 1 && <ToolContentActions><nav aria-label="Output pages" className="flex items-center gap-3 py-2 text-xs text-[var(--text-muted)]">
   <button type="button" className="cursor-pointer disabled:opacity-40" disabled={index===0} onClick={()=>setSelectedPage(index-1)}>Previous</button>
   <span>Page {index+1} of {pages.length}</span>
   <button type="button" className="cursor-pointer disabled:opacity-40" disabled={index===pages.length-1} onClick={()=>setSelectedPage(index+1)}>Next</button>
  </nav></ToolContentActions>}
 </div>;
}
export function WrittenFilePreview({step}) {
 return <section className="tool-written-file" aria-label="Written file content">
  <PagedText text={step.args.content} language={languageOfPath(step.args?.relative_path)||'text'} numbered />
 </section>;
}

// JSON parsing and highlighting run only for the mounted, active detail tab.
export function ToolOutputText({children, json = false, className = '', ...props}) {
 const text = typeof children === 'string' ? children : String(children ?? '');
 const highlighted = useMemo(() => json || isJsonText(text), [json, text]);
 return <PagedText {...props} text={text} language={highlighted?'json':null} className={className}/>;
}

export function WebToolPreview({view}) {
 if(view.type==='json') return <ToolOutputText json className="tool-detail-raw tool-result-content">{JSON.stringify(view.value,null,2)}</ToolOutputText>;
 if(view.type==='text') return <section aria-label="Web page findings" className="tool-web-text">{view.text}</section>;
 return <section aria-label="Web search findings" className="tool-web-findings">
  {view.results.length===0 && <p className="text-xs text-[var(--text-secondary)]">{view.message || 'No results found.'}</p>}
  {view.results.map((result,i)=>{
   let url=null;try {const parsed=new URL(result.url);if(['http:','https:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password)url=parsed;}catch{}
   return <article key={i}>
    <p className="tool-web-source">{url?.hostname ?? result.source ?? ''}</p>
    <p className="tool-web-title">{url?<LinkPopover href={url.href}>{result.title||url.href}</LinkPopover>:result.title}</p>
    {result.snippet && <p className="tool-web-snippet">{result.snippet}</p>}
   </article>;
  })}
  {view.truncated && <p className="tool-preview-note">Showing the results returned by this search; more results may be available.</p>}
 </section>;
}


export function ScheduledTaskConfirmation({ result }) {
  let value = result;
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return null; } }
  const task = value?.task;
  if (!task?.id || !task?.schedule) return null;
  return <div className="space-y-1 text-xs"><strong>{task.name}</strong><p>{value.note}</p><p>{task.timezone}</p>
    {task.nextRunAt != null && <p>Next run: {new Intl.DateTimeFormat(undefined, {timeZone:task.timezone, dateStyle:'medium',timeStyle:'short'}).format(task.nextRunAt)}</p>}
    <button type="button" className="ui-secondary-button material-control sk-button px-2 py-1 cursor-pointer" onClick={() => window.dispatchEvent(new CustomEvent('continuum:open-scheduled-task',{detail:{taskId:task.id}}))}>Open task</button>
  </div>;
}
