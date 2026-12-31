'use strict';
// Workspace role files are definitions, never permission grants or executors.
const fs=require('node:fs'),path=require('node:path');
const {db}=require('./db');
const fail=(message)=>{throw Object.assign(new Error(message),{code:'CREW_INVALID_ROLE'});};
function root(sessionId){const value=require('./toolPermissions').sessionProject(sessionId)?.root_path;if(!value)fail('Roles require an owning Workspace.');return fs.realpathSync(value);}
function file(sessionId,role){
  if(typeof role!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/.test(role))fail('Use a role filename slug, for example migration-writer.');
  let current=root(sessionId);
  for(const part of ['.continuum','crew-roles',role+'.json']){current=path.join(current,part);if(fs.lstatSync(current).isSymbolicLink())fail('Role definitions cannot follow symlinks.');}
  if(!fs.statSync(current).isFile()||fs.statSync(current).size>65536)fail('Role files must be JSON files below 64 KiB.');
  return current;
}
function normalize(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['name','profile','instructions','persona_id','model','tools','limits'].includes(key)))fail('Role fields: name, profile, instructions, persona_id, model, tools, limits.');
  const profile=require('./subagents/workerContext').normalizeProfile(value.profile??'research');
  if(value.name!==undefined&&(typeof value.name!=='string'||!value.name.trim()||value.name.length>100))fail('Role name must be 1–100 characters.');
  const instructions=value.instructions??'';
  if(typeof instructions!=='string'||instructions.length>8000||instructions.includes('\0'))fail('Role instructions must be at most 8,000 characters.');
  const allowed=new Set(['browser',...require('./subagents/agentLoop').CHILD_TOOL_NAMES,...require('./subagents/workerContext').toolsFor(profile)]);
  if(value.tools!==undefined&&(!Array.isArray(value.tools)||value.tools.length>40||value.tools.some(name=>typeof name!=='string'||!allowed.has(name))))fail('Role tools must be a subset of the selected capability profile. Coordination and own-history reads remain available.');
  const limits=value.limits??{};
  if(!limits||typeof limits!=='object'||Array.isArray(limits)||Object.entries(limits).some(([key,n])=>!['maxTurns','maxToolCalls'].includes(key)||!Number.isSafeInteger(n)||n<1||n>10000000))fail('Role limits support positive maxTurns and maxToolCalls only.');
  const result={name:value.name?.trim()??profile,profile,instructions,limits:{...limits},...(value.tools!==undefined?{tools:[...new Set(value.tools)]}:{})};
  if(value.persona_id!==undefined){if(typeof value.persona_id!=='string'||value.persona_id.length>128||!value.persona_id)fail('Use an existing persona ID.');result.persona_id=value.persona_id;}
  if(Object.hasOwn(value,'model'))result.model=require('./subagents/modelSelection').normalizeSubagentModel(value.model);
  return result;
}
function resolve(sessionId,{role,persona_id,profile}={}){
  let value=role?normalize(JSON.parse(fs.readFileSync(file(sessionId,role),'utf8'))):normalize({profile:profile??'research'});
  if(profile!==undefined&&role&&profile!==value.profile)fail('The requested profile conflicts with the role’s capability tier.');
  const persona=persona_id??value.persona_id;
  if(persona){const agent=require('./agentManager').getAgent(persona);value={...value,persona_id:agent.id,persona_name:agent.name,instructions:[require('./personality').personalityInstructions(agent.characteristics),agent.system_prompt,value.instructions].filter(Boolean).join('\n\n')};}
  return {...value,...(role?{role_id:role}:{})};
}
function list(sessionId,{offset=0,role,personas=false}={}){
  if(!Number.isSafeInteger(offset)||offset<0)fail('offset must be nonnegative.');
  if(role)return {success:true,role:resolve(sessionId,{role})};
  if(personas){const rows=db.prepare('SELECT id,name,substr(description,1,180) description FROM agents ORDER BY name,id LIMIT 11 OFFSET ?').all(offset);return {success:true,personas:rows.slice(0,10),has_more:rows.length>10,...(rows.length>10?{next_offset:offset+10}:{})};}
  const directory=path.join(root(sessionId),'.continuum','crew-roles');
  let names=[];try{if(fs.lstatSync(path.dirname(directory)).isSymbolicLink()||fs.lstatSync(directory).isSymbolicLink())fail('Role directories cannot follow symlinks.');names=fs.readdirSync(directory).filter(name=>/^[a-z][a-z0-9_-]{0,63}\.json$/.test(name)).sort();}catch(error){if(error.code!=='ENOENT')throw error;}
  return {success:true,directory:'.continuum/crew-roles',roles:names.slice(offset,offset+10).map(name=>{const role=name.slice(0,-5);try{const value=normalize(JSON.parse(fs.readFileSync(file(sessionId,role),'utf8')));return {role,name:value.name,profile:value.profile,persona_id:value.persona_id??null,custom_model:Object.hasOwn(value,'model')};}catch(error){return {role,error:error.message};}}),has_more:offset+10<names.length,...(offset+10<names.length?{next_offset:offset+10}:{})};
}
module.exports={normalize,resolve,list};
