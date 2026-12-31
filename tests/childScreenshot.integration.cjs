// Run with Electron under Xvfb, passing a local vision-enabled llama-server port.
// Script just the tool selection. The final answer must come from real pixels.
'use strict';
const {app,BrowserWindow,WebContentsView,session}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'child-screenshot-'));
app.setPath('userData',directory);
const port=Number(process.argv[2]);
const code=String(require('node:crypto').randomInt(100000,1000000));
const server=require('node:http').createServer((req,res)=>{
  res.setHeader('Content-Type','text/html');
  res.end('<canvas width="1180" height="650"></canvas><script>const c=document.querySelector("canvas").getContext("2d");c.font="bold 220px sans-serif";c.fillText("'+code+'",130,400)</script>');
});
setTimeout(()=>app.exit(2),120000).unref();
app.whenReady().then(async()=>{
  const props=await (await fetch('http://127.0.0.1:'+port+'/props')).json();
  assert.equal(props.modalities.vision,true);
  const engine={provider:'local',modelId:props.model_path,port,contextLength:props.default_generation_settings.n_ctx};
  const db=require('../src/main/db');db.initDatabase(directory);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const window=new BrowserWindow({show:false});
  await window.loadURL('data:text/html,Host');
  const browser=require('../src/main/browserPane');
  const pane=browser.createBrowserPane({window,WebContentsView,session});
  browser.getService=()=>pane;
  const root=path.join(directory,'project');fs.mkdirSync(root);
  const project=require('../src/main/projectManager').createProject({name:'QA',root_path:root});
  require('../src/main/sessionManager').getOrCreateSession('parent','fixture',project.id);
  const context=require('../src/main/lspExecutionContext').createContext('parent','workspace_write','run');
  const runtime=require('../src/main/subagents'),run=runtime.runInvestigation;
  const {localEngineFetch}=require('../src/main/localEngineFetch');
  let turn=0,observed=false;
  const tool=args=>Response.json({choices:[{finish_reason:'tool_calls',message:{content:'',tool_calls:[{id:'call'+turn,type:'function',function:{name:'browser',arguments:JSON.stringify(args)}}]}}],usage:{prompt_tokens:100,completion_tokens:20}});
  runtime.runInvestigation=options=>run({...options,fetchImpl:async(url,options)=>{
    if(!url.endsWith('/chat/completions'))return localEngineFetch(url,options);
    const request=JSON.parse(options.body);
    if(++turn===1)return tool({operation:'open',url:origin});
    if(turn===2)return tool({operation:'screenshot',tab_id:pane.list({sessionId:'parent'})[0].id});
    if(turn===3){
      const pixel=request.messages.at(-1).content.find(part=>part.type==='image_url');
      const receipt=JSON.parse(request.messages.at(-2).content);
      assert.ok(receipt.screenshot_id && receipt.image_available);
      assert.equal(pixel.image_url.url,'data:image/png;base64,'+fs.readFileSync(receipt.screenshot_path).toString('base64'));
      assert.ok(!JSON.stringify(request.messages,(key,value)=>key==='image_url'?undefined:value).includes(code));
      observed=true;
    }
    return localEngineFetch(url,options);
  }});
  const result=await require('../src/main/tools/subagent').executeSpawnSubagent({task:'Read the six large digits shown on the canvas from the screenshot. Reply with just the digits. Once you have the screenshot, no further tools are needed.',engine,rootPath:root,parentSessionId:'parent',executionContext:context,profile:'reviewer',browser:'isolated',browser_test_origin:origin});
  console.log('Expected',code,'answer',String(result).slice(0,350));
  assert.ok(observed && result.includes(code));
  assert.equal(pane.list({sessionId:'parent'}).length,0);
  pane.dispose();window.destroy();server.close();db.closeDatabase();app.exit(0);
}).catch(error=>{console.error(error.message.slice(0,350));app.exit(1);});
