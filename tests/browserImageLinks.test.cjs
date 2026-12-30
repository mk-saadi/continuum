const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('Reddit duplicate post link opens the displayed image without changing unrelated links',()=>{
  const opens=[];
  let click;
  const location = new URL('https://www.reddit.com/r/test/comments/123/post/');
  const window = {
    addEventListener(name,fn){ if(name==='click') click=fn; },
    open(...args){opens.push(args);}
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/main/browserInputPreload'),'utf8'),
    {require:()=>({}),URL,window,location});
  const image={tagName:'IMG',currentSrc:'https://preview.redd.it/example.jpg?width=720&s=abc'};
  const link={tagName:'A',target:'_blank',href:location.href};
  const event={isTrusted:true,button:0,composedPath:()=>[image,link],preventDefault(){},stopImmediatePropagation(){}};
  click(event);
  click({...event,ctrlKey:true});
  link.href=location.origin+'/r/other/';
  click(event);
  assert.deepEqual(opens,[[image.currentSrc,'_blank','noopener']]);
});
