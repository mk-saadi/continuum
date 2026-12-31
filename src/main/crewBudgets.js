'use strict';
// Assignment ledger: shared by its worker, repairs, checks and reviewers.
// Reservations survive interruption; absent provider usage is never a refund.
const {db}=require('./db');
const bindings=new WeakMap();
const fields=['maxToolCalls','maxTurns','maxInputTokens','maxOutputTokens'];
function normalize(value={}){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.entries(value).some(([key,n])=>!fields.includes(key)||!Number.isSafeInteger(n)||n<1||n>1000000000))throw Object.assign(new Error('budget supports positive maxToolCalls, maxTurns, maxInputTokens and maxOutputTokens.'),{code:'CREW_INVALID_BUDGET'});
  return {...value};
}
// A model-suggested assignment cap should not silently override a user
// setting of Unlimited. Match explicit limits to their own units, not to
// unrelated numbers in the task (file counts, versions, etc.).
function assignmentLimits(value, objective = '') {
  const budget = normalize(value);
  if (!Object.keys(budget).length) return budget;
  const settings = require('./subagents/budgetSettings').getBudgetSettings();
  if (settings.mode !== 'custom') return budget;
  const units = {
    maxToolCalls: 'tool[ -]?calls?', maxTurns: '(?:turns?|model requests?)',
    maxInputTokens: 'input tokens?', maxOutputTokens: '(?:output |completion )?tokens?',
  };
  const text = objective.replace(/(\d),(?=\d{3})/g, '$1').replace(/\b(\d+)k\b/gi, '$1000');
  for (const key of Object.keys(budget)) {
    if (settings[key] !== 'unbounded') continue;
    const amount = budget[key];
    const unit = '(?:' + units[key] + '|' + key + ')';
    const explicit = new RegExp('\\b(?:' + amount + '[ -]*' + unit + '|' + unit +
      '[ "=:]*(?:(?:limit|budget|cap|of|to)\\s*)*' + amount + ')\\b', 'i');
    if (!explicit.test(text)) delete budget[key];
  }
  return budget;
}
function bind(state,session){
  const id=Object.hasOwn(session,'crewAssignmentId')?session.crewAssignmentId:session.continuationOptions?.crewAssignmentId;
  if(id&&db.prepare('SELECT 1 FROM crew_tasks t JOIN crews c ON c.id=t.crew_id WHERE t.id=? AND c.session_id=?').get(id,session.parentSessionId))bindings.set(state,id);
  else bindings.delete(state);
}
function row(id){const task=db.prepare('SELECT budget,budget_usage FROM crew_tasks WHERE id=?').get(id);return task?{limits:JSON.parse(task.budget),usage:JSON.parse(task.budget_usage)}:null;}
function write(id,usage){db.prepare('UPDATE crew_tasks SET budget_usage=? WHERE id=?').run(JSON.stringify(usage),id);}
function reason(value){
  if(!value)return null;const {limits:l,usage:u}=value;
  if(u.overrun)return u.overrun;
  for(const [limit,field,stop] of [['maxToolCalls','tool_calls','tool_limit'],['maxTurns','turns','turn_limit'],['maxInputTokens','input_tokens','input_budget'],['maxOutputTokens','output_tokens','output_budget']])if(l[limit]!==undefined&&(u[field]??0)>=l[limit])return 'assignment_'+stop;
  return null;
}
function exhaustion(state){const id=bindings.get(state);return id?reason(row(id)):null;}
function tool(state){const id=bindings.get(state);if(!id)return null;return db.transaction(()=>{const value=row(id),stop=value.usage.overrun??(value.limits.maxToolCalls!==undefined&&(value.usage.tool_calls??0)>=value.limits.maxToolCalls?'assignment_tool_limit':null);if(stop)return stop;value.usage.tool_calls=(value.usage.tool_calls??0)+1;write(id,value.usage);return null;}).immediate();}
function reserve(state,input,output){
  const id=bindings.get(state);if(!id)return null;
  return db.transaction(()=>{
    const value=row(id),{limits:l,usage:u}=value;
    const exhausted=reason(value);
    const stop=(exhausted==='assignment_tool_limit'?null:exhausted)??(l.maxInputTokens!==undefined&&(u.input_tokens??0)+input>l.maxInputTokens?'assignment_input_budget':null);
    // Keep room for later tool turns when the backend may omit usage.
    // A hard cap still counts every unmeasured reservation in full.
    const left = l.maxOutputTokens === undefined ? Infinity : l.maxOutputTokens - (u.output_tokens ?? 0);
    const available = Math.min(output, left, Number.isFinite(left) && left >= 2048 && l.maxTurns !== (u.turns ?? 0) + 1
      ? Math.max(1024, Math.floor(left / 4)) : Infinity);
    const minimum=require('./subagents/budgets').MIN_COMPLETION_RESERVE;
    if(stop||available<minimum)throw Object.assign(new Error('Assignment budget exhausted: '+(stop??'assignment_output_budget')),{code:'SUBAGENT_BUDGET_EXCEEDED',stopReason:stop??'assignment_output_budget'});
    u.turns=(u.turns??0)+1;u.input_tokens=(u.input_tokens??0)+input;u.output_tokens=(u.output_tokens??0)+available;
    u.estimated_input=(u.estimated_input??0)+input;u.reserved_output=(u.reserved_output??0)+available;
    write(id,u);return {id,input,output:available};
  }).immediate();
}
function settle(reservation,input,output,estimated=null){
  if(!reservation)return;
  db.transaction(()=>{const value=row(reservation.id);if(!value)return;const u=value.usage;
    if(input!==null){u.input_tokens+=input-reservation.input;u.estimated_input-=reservation.input;}
    if(output!==null){u.output_tokens+=output-reservation.output;u.reserved_output-=reservation.output;}
    if(output===null && estimated!==null && value.limits.maxOutputTokens===undefined){
      u.output_tokens+=estimated-reservation.output;
      u.reserved_output-=reservation.output;
      u.estimated_output=(u.estimated_output??0)+estimated;
    }
    if(output!==null&&output>reservation.output)u.overrun='assignment_provider_budget_violation';
    if(value.limits.maxInputTokens!==undefined&&u.input_tokens>value.limits.maxInputTokens)u.overrun='assignment_input_budget';
    write(reservation.id,u);
  }).immediate();
}
function preview(sessionId){
  const state=require('./crew').inspect(sessionId),rows=db.prepare("SELECT budget,budget_usage FROM crew_tasks WHERE crew_id=? AND status IN ('pending','running','blocked')").all(state.crew_id);
  const ceiling=(limit,field)=>{let total=0;for(const row of rows){const l=JSON.parse(row.budget),u=JSON.parse(row.budget_usage);if(l[limit]===undefined)return null;total+=Math.max(0,l[limit]-(u[field]??0));}return Number.isSafeInteger(total)?total:null;};
  const tools=ceiling('maxToolCalls','tool_calls'),pool=state.run?.max_tool_calls==null?null:Math.max(0,state.run.max_tool_calls-state.run.tool_calls);
  return {success:true,crew_id:state.crew_id,unfinished_assignments:rows.length,members:state.active_members,remaining_ceilings:{tool_calls:pool===null?tools:tools===null?pool:Math.min(pool,tools),model_requests:ceiling('maxTurns','turns'),input_tokens:ceiling('maxInputTokens','input_tokens'),output_tokens:ceiling('maxOutputTokens','output_tokens')},note:'Configured ceilings, not a price quote. Null means no complete assignment-level ceiling is configured. Existing role, child and shared limits still apply; provider/model slots determine actual concurrency. No members were started.'};
}
module.exports={normalize,assignmentLimits,bind,row,exhaustion,tool,reserve,settle,preview};
