import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { LuCheck } from 'react-icons/lu';
import React, {useContext, useId} from 'react';
import {RichResponseContext} from './RichResponseContext.jsx';
const text = (v,n=800) => typeof v === 'string' ? v.slice(0,n) : '';
function InlineText({value}) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml
    allowedElements={['p','strong','em','del','code','a','br']} unwrapDisallowed
    components={{
      p: ({children}) => <>{children}{' '}</>,
      a: ({href,children}) => /^(https?:|mailto:)/i.test(href ?? '')
        ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
        : <span>{children}</span>,
    }}>{text(value)}</ReactMarkdown>;
}
export function Timeline({data}) {
 return <div className="rich-block rich-timeline">
  <div className="rich-timeline-header"><div className="rich-timeline-heading">{data.title&&<div className="rich-title">{text(data.title,120)}</div>}{data.subtitle&&<p className="rich-timeline-subtitle">{text(data.subtitle,400)}</p>}</div>{data.badge&&<span className="rich-timeline-badge">{text(data.badge,60)}</span>}</div>
  <ol>{data.events.slice(0,16).map((event,i)=>{
   const status=['done','current','planned'].includes(event.status)?event.status:'default';
   return <li key={i} data-status={status}><span className="rich-timeline-dot" aria-hidden="true"/><div className="rich-timeline-date">{text(event.date,80)}</div><div className="rich-timeline-content"><div className="rich-timeline-event-heading"><span className="rich-card-title">{text(event.title,120)}</span>{status==='current'&&<span className="rich-timeline-badge">Current</span>}{status==='done'&&<span className="sr-only">Completed</span>}{status==='planned'&&<span className="sr-only">Planned</span>}</div>{event.body&&<p className="rich-card-body">{text(event.body)}</p>}</div></li>;
  })}</ol>
 </div>;
}
export function Callout({data}) {
 const context=useContext(RichResponseContext);
 if(!context.workspace)return <div className="rich-callout-plain"><strong>{text(data.title,120)}</strong><p><InlineText value={data.body}/></p></div>;
 const tone=['info','success','warning','error'].includes(data.tone)?data.tone:'info';
 return <aside className="rich-block rich-callout" data-tone={tone}><span className="rich-callout-icon" aria-label={tone}>{{info:'i',success:'✓',warning:'!',error:'×'}[tone]}</span><div><div className="rich-card-title">{text(data.title,120)}</div><p className="rich-card-body"><InlineText value={data.body}/></p></div></aside>;
}
export function Choices({data}) {
 const context=useContext(RichResponseContext);
 const titleId=useId();
 const key=JSON.stringify([context.messageId,data]);
 const selected=context.selections[key]?.labels??[];
 const options=data.options.slice(0,8).map(option=>typeof option==='string'?{label:option}:option).filter(option=>text(option?.label));
 return <div className="rich-block rich-choices" role="group" aria-labelledby={titleId} aria-disabled={context.disabled||!context.onChange}><div id={titleId} className="rich-choice-question">{text(data.question,240)}</div>{data.detail&&<p className="rich-choice-detail">{text(data.detail,400)}</p>}<div className="rich-choice-options">{options.map((option,i)=><label className="rich-choice sk-check-row relative" key={i}><input className="sk-checkbox peer sr-only" type="checkbox" disabled={context.disabled||!context.onChange} checked={selected.includes(option.label)} onChange={event=>context.onChange(key,{question:text(data.question,240),labels:event.target.checked?[...selected,option.label]:selected.filter(label=>label!==option.label)})}/><span aria-hidden="true" className="material-checkbox sk-checkbox-face mt-0.5 grid size-4 shrink-0 place-items-center"><LuCheck size={12} strokeWidth={3}/></span><span><strong>{text(option.label,120)}</strong>{option.hint&&<small>{text(option.hint,240)}</small>}</span></label>)}</div><p className="rich-choice-hint">Optional · Selected answers are included with your next message when you press Send.</p></div>;
}
