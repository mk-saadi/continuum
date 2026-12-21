'use strict';
// GLM's tool template uses arg_key/arg_value, with bare string values. Some
// serving parsers leave a suffix of that protocol inside one JSON value when
// opening arg_value tags are omitted. Recover only the observed Crew identity
// case, using the advertised schema; never reinterpret task/source content.
const {crewMalformedFields}=require('./toolValidation.cjs');
const MAX_ARGUMENT_CHARS=500000;
function matches(value,schema){
  if(!schema)return false;
  if(schema.enum&&!schema.enum.includes(value))return false;
  if(schema.type==='string')return typeof value==='string'&&(!schema.maxLength||value.length<=schema.maxLength);
  if(schema.type==='boolean')return typeof value==='boolean';
  if(schema.type==='integer'||schema.type==='number')return typeof value==='number'&&Number.isFinite(value)&&(schema.type!=='integer'||Number.isSafeInteger(value))&&(schema.minimum===undefined||value>=schema.minimum)&&(schema.maximum===undefined||value<=schema.maximum);
  if(schema.type==='array')return Array.isArray(value)&&(!schema.maxItems||value.length<=schema.maxItems)&&value.every(item=>matches(item,schema.items));
  if(schema.type==='object')return value!==null&&typeof value==='object'&&!Array.isArray(value)&&(schema.required??[]).every(key=>Object.hasOwn(value,key))&&Object.entries(value).every(([key,item])=>!['__proto__','prototype','constructor'].includes(key)&&(Object.hasOwn(schema.properties??{},key)?matches(item,schema.properties[key]):schema.additionalProperties!==false));
  return false;
}
function decode(value,schema){
  const text=value.trim();let parsed=text;
  if(schema.type!=='string'||text.startsWith('"')){try{parsed=JSON.parse(text);}catch{return {ok:false};}}
  return matches(parsed,schema)?{ok:true,value:parsed}:{ok:false};
}
function normalizeCrewCall(call,tools){
  if(call.function?.name!=='manage_crew'||typeof call.function.arguments!=='string'||call.function.arguments.length>MAX_ARGUMENT_CHARS)return call;
  let original;try{original=JSON.parse(call.function.arguments);}catch{return call;}
  const fields=crewMalformedFields(original);if(fields.length!==1)return call;
  const schema=tools.find(tool=>tool.function?.name===call.function.name)?.function?.parameters;
  if(!schema?.properties)return call;
  const field=fields[0],text=original[field];
  const separator=/<\/arg_value>\s*<arg_key>([A-Za-z_][A-Za-z0-9_]*)<\/arg_key>\s*/g;
  const parts=[];let key=field,start=0,match;
  while((match=separator.exec(text))){parts.push([key,text.slice(start,match.index)]);key=match[1];start=separator.lastIndex;}
  if(!parts.length)return call;
  parts.push([key,text.slice(start).replace(/\s*<\/arg_value>\s*$/,'')]);
  const recovered={...original},seen=new Set();delete recovered[field];
  for(const [name,raw] of parts){
    if(seen.has(name)||Object.hasOwn(recovered,name)||!Object.hasOwn(schema.properties,name)||['__proto__','prototype','constructor'].includes(name))return call;
    seen.add(name);
    const value=raw.replace(/^\s*<arg_value>/,'');
    // Unconsumed protocol delimiters mean the boundaries are ambiguous.
    if(/<\/?arg_(?:key|value)\b/i.test(value))return call;
    const decoded=decode(value,schema.properties[name]);if(!decoded.ok)return call;
    Object.defineProperty(recovered,name,{value:decoded.value,enumerable:true,writable:true,configurable:true});
  }
  if(!matches(recovered,schema)||crewMalformedFields(recovered).length)return call;
  const normalized={...call,function:{...call.function,arguments:JSON.stringify(recovered)}};
  // Local evidence, never an extra field in the provider's tool-call schema.
  Object.defineProperty(normalized,'argumentNormalization',{value:{format:'glm-arg-tags',fields:[...seen]}});
  return normalized;
}
function attach(response,model,tools){
  if(!/(?:^|[\/_.-])glm(?:[\d_.-]|$)/i.test(model)||!Array.isArray(tools)||!tools.some(tool=>tool.function?.name==='manage_crew'))return response;
  // Run after full call assembly in either consumer. This leaves streaming,
  // cancellation, response usage and token reservations unchanged.
  response.normalizeToolCalls=calls=>calls.map(call=>normalizeCrewCall(call,tools));
  return response;
}
module.exports={attach,normalizeCrewCall};
