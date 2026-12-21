'use strict';
const {validationDiagnostic}=require('./toolValidation.cjs');
function textOf(content){return typeof content==='string'?content:Array.isArray(content)?content.filter(part=>part?.type==='text').map(part=>part.text).join('\n'):'';}
function stopRequested(content){
  // Only direct user instructions, not fenced examples or quoted documents.
  const text=textOf(content).replace(/^\s*@crew\s+/i,'').replace(/```[\s\S]*?```/g,'').replace(/^\s*>.*$/gm,'');
  const prefix='(?:^|[.!?\\n])\\s*(?:(?:[-*+]|\\d+[.)])\\s+)?(?:please\\s+)?';
  return new RegExp(prefix+'(?:stop|halt)(?: the run)?(?: immediately)? (?:on|after) (?:(?:any|a|the first|another) )?(?:failed|failing) (?:lead )?tool[ -]call\\b','i').test(text)||
    new RegExp(prefix+'(?:stop|halt)(?: the run)?(?: immediately)? (?:if|when) (?:(?:any|a|another|a further|any further|more) )?(?:lead )?tool[ -]call (?:fails|errors)\\b','i').test(text)||
    new RegExp(prefix+'if (?:(?:any|a|another|any further) )?(?:lead )?(?:tool[ -])?call fails,? (?:then )?(?:stop|halt)\\b','i').test(text);
}
function parsed(value){if(typeof value!=='string')return value;try{return JSON.parse(value);}catch{return null;}}
function validationRefusal(step){const result=parsed(step.result);return Boolean(result&&(result.error_type==='validation'||result.validation_field||validationDiagnostic(result,step.toolName)||['CREW_WORK_UNFINISHED','CREW_PLAN_STEP_REQUIRED','CREW_REVIEW_REQUIRED','CREW_DEPENDENCIES_REQUIRED','CREW_PLAN_SCOPE_REQUIRED','INVALID_CREW_TASKS','CREW_ASSIGNMENT_CONFLICT','CREW_DUPLICATE_ASSIGNMENT','CREW_TASK_NOT_FOUND','CREW_ASSIGNMENT_BLOCKED','PLAN_WORKSPACE_NOT_FRESH'].includes(result.code)||/^PLAN_REQUIREMENTS_/.test(result.code??'')||/^CREW_INVALID_/.test(result.code??'')||String(result.error??'').startsWith('[VALIDATION RETRY BLOCKED]')||Array.isArray(result.valid_statuses)));}
function facts(steps){const calls=steps.filter(step=>step.type==='tool_call');return {tool_calls:calls.filter(step=>['complete','error'].includes(step.status)).length,failed_calls:calls.filter(step=>step.status==='error').length,validation_refusals:calls.filter(step=>step.status==='error'&&validationRefusal(step)).length,not_executed:calls.filter(step=>step.status==='rejected').length};}
module.exports={textOf,stopRequested,validationRefusal,facts};
