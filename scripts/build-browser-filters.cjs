'use strict';
// Usage: node scripts/build-browser-filters.cjs easylist.txt easyprivacy.txt
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {FiltersEngine} = require('@ghostery/adblocker');
const dir = path.join(__dirname,'../src/main/browserFilters');
const sources = [];
const rules = ['easylist','easyprivacy'].map((name,i) => {
  const text = fs.readFileSync(process.argv[i+2],'utf8');
  if (!text.toLowerCase().includes('! title: ' + name + '\n') || text.length < 500000) throw Error('Invalid '+name);
  sources.push({url:'https://easylist.to/easylist/'+name+'.txt',version:text.match(/! Version: (\d+)/)[1],
    sha256:createHash('sha256').update(text).digest('hex')});
  return text;
}).join('\n');
// Ghostery has no popup request type. Compile positive popup rules and
// exceptions separately as subdocuments, evaluated only on new windows.
const popup = [];
for (const line of rules.split('\n')) {
  if (!line.includes('$') || /^[![]/.test(line) || line.includes('##')) continue;
  const index = line.lastIndexOf('$');
  const options = line.slice(index+1).split(',');
  if (options.includes('popup')) popup.push(line.slice(0,index+1) + options.map(v=>v==='popup'?'subdocument':v).join(','));
}
if (!popup.length) throw Error('Missing popup filters');
for (const [name,text] of [['standard',rules],['popup',popup.join('\n')]]) {
  const engine = FiltersEngine.parse(text,{loadExtendedSelectors:false,loadCSPFilters:false});
  fs.writeFileSync(path.join(dir,name+'.bin'),engine.serialize());
}
fs.writeFileSync(path.join(dir,'NOTICE.json'),JSON.stringify({
  attribution:'The EasyList authors (https://easylist.to/)',
  license:'CC BY-SA 3.0 https://creativecommons.org/licenses/by-sa/3.0/',
  changes:'Compiled with Ghostery, with separate popup rules mapped to subdocuments. The compiled lists retain the same license.',
  sources, popupRules:popup.length
},null,2)+'\n');
