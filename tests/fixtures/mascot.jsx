import PreviewModal from '../../src/components/chat/PreviewModal.jsx';
import { ViewActivity } from '../../src/context/ViewActivity.jsx';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import NewChatMascot from '../../src/components/mascot/NewChatMascot';
import FloatingMascot from '../../src/components/mascot/FloatingMascot';
import { mascotInsets } from '../../src/lib/mascotGeometry.mjs';
import ChatInputBar from '../../src/components/ChatInputBar';
import MascotSettings from '../../src/components/mascot/MascotSettings';
import { UIStateProvider, useModalActions } from '../../src/context/UIStateContext';
import { mascotEvent, selectMascotSession, mascotAttention, mascotComposing, mascotModel } from '../../src/lib/mascotActivity.mjs';
import { updateMascotSettings, getMascotSettings } from '../../src/lib/mascotStore.mjs';
import '../../src/index.css';
import '../../src/styles/shared-ui.css';
import '../../src/styles/appearance.css';
import '../../src/styles/skeu-kit.css';
import '../../src/styles/skeu.css';
import '../../src/styles/skeu-surfaces.css';
import '../../src/styles/skeu-buttons.css';
import '../../src/styles/skeu-form-controls.css';
import { applyTheme } from '../../src/lib/themes.mjs';
applyTheme(document.documentElement, 'dark');
document.documentElement.dataset.appearance = 'skeu';
window.api = { getAppSettings: async () => JSON.parse(localStorage.getItem('fixture-settings') || '{}'), saveAppSettings: async (patch) => { localStorage.setItem('fixture-settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('fixture-settings') || '{}'), ...patch })); } };
window.mascotTest = { insets: mascotInsets, event: mascotEvent, select: selectMascotSession, attention: mascotAttention, model: mascotModel, update: updateMascotSettings, get: getMascotSettings };
function ModalProbe() { const actions = useModalActions(); window.mascotTest.modals = actions; return <dialog id="approval"><p>Tool approval required</p><button id="approve" onClick={() => document.querySelector('#approval').close()}>Approve</button></dialog>; }
const compose = composing => mascotComposing('composer-fixture', composing);
function ComposerProbe() { return <ChatInputBar sessionId="composer-fixture" canSubmit onSubmit={() => {}} onComposingChange={compose} />; }
function ViewerProbe() {
 const [open,setOpen]=useState(false);window.mascotTest.openViewer=setOpen;
 return open ? <PreviewModal title="Project preview" onClose={()=>setOpen(false)} onReload={()=>{}}><div>Controlled localhost preview surface</div></PreviewModal> : null;
}
function Fixture() { const [welcome, setWelcome] = useState(false); window.mascotTest.showWelcome = setWelcome; const [welcomeActive, setWelcomeActive] = useState(true); window.mascotTest.activateWelcome = setWelcomeActive; const [active, setActive] = useState(true); return <UIStateProvider><ModalProbe /><ViewerProbe /><main style={{ maxWidth: 520, padding: 24 }}><h1>Continuum mascot</h1><button id="toggle-preview" onClick={() => setActive(v => !v)}>Toggle preview context</button><MascotSettings active={active}/><button id="underlay">Application control</button><ComposerProbe />{welcome && <ViewActivity active={welcomeActive}><NewChatMascot /></ViewActivity>}</main><FloatingMascot tab={{sessionId:'theme-test',title:'Update calendar page design'}} /></UIStateProvider>; }
createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture /></React.StrictMode>);
