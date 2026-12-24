import React from 'react';
import {createRoot} from 'react-dom/client';
import {RichBlock} from '../../src/components/RichBlocks';
import ChatMessage from '../../src/components/ChatMessage';
const flows={
 legacy:{title:'Saved flow · split and merge',steps:[{title:'Plan',body:'Agree on the work'},{parallel:[{title:'Design',body:'Build the interface'},{title:'Runtime',body:'Build the engine'},{title:'Tests',body:'Verify the result'}]},{title:'Ship',body:'Bring the branches together'}]},
 grouped:{title:'Intake · grouped and labeled routing',direction:'LR',groups:[{id:'intake',title:'Intake'}],nodes:[{id:'form',title:'Form',body:'User submits',group:'intake'},{id:'validate',title:'Validate',body:'Check inputs',group:'intake'},{id:'process',title:'Process',body:'Do the work'},{id:'done',title:'Done',shape:'stadium'},{id:'error',title:'Error',body:'Show what failed'}],edges:[{from:'form',to:'validate'},{from:'validate',to:'process',label:'valid'},{from:'validate',to:'error',label:'invalid'},{from:'process',to:'done'}]},
 cycle:{title:'Review cycle · return path',direction:'LR',nodes:[{id:'start',title:'Start',shape:'stadium'},{id:'work',title:'Build',body:'Implement the change'},{id:'review',title:'Pass?',shape:'diamond'},{id:'ship',title:'Ship',shape:'stadium'}],edges:[{from:'start',to:'work'},{from:'work',to:'review'},{from:'review',to:'ship',label:'yes'},{from:'review',to:'work',label:'retry',style:'dashed'}]},
 compare:{title:'Side-by-side grouped graphs',direction:'LR',groups:[{id:'a',title:'Client',direction:'TD'},{id:'b',title:'Server',direction:'TD'}],nodes:[{id:'a1',title:'Compose request',group:'a'},{id:'a2',title:'Render result',group:'a'},{id:'b1',title:'Validate request',group:'b'},{id:'b2',title:'Read database',shape:'cylinder',group:'b'}],edges:[{from:'a1',to:'a2'},{from:'b1',to:'b2'}]},
};
window.flowExamples=flows;
const fence=String.fromCharCode(96).repeat(3);
createRoot(document.getElementById('root')).render(<main style={{maxWidth:1100,margin:'auto',padding:24}}>
<h1 style={{fontSize:20,marginBottom:20}}>Continuum · imported OpenGhost flow layout</h1>
{Object.entries(flows).map(([name,data])=><section key={name} id={`flow-${name}`} style={{padding:16,border:'1px solid var(--border)',marginBottom:24,borderRadius:6}}><RichBlock kind="flow" raw={JSON.stringify(data)} fallback={<p role="alert">Failed flow</p>}/></section>)}
<section id="flow-markdown"><ChatMessage message={{id:99,role:'assistant',content:`${fence}json:flow\n${JSON.stringify(flows.grouped)}\n${fence}`}}/></section>
</main>);
