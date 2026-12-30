import { useModalActions } from '../context/UIStateContext.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { useTabs } from '../context/TabContext.jsx';

export function CompanionMascot({children}) {
  const [attached,setAttached] = useState(null);
  useEffect(() => window.desktopCompanion?.subscribe('attached',setAttached), []);
  return attached ? null : children;
}

export function useCompanionTabs() {
  const api = window.desktopCompanion;
  const modals = useModalActions();
  const { tabs, activeTab, activateTab, openBackgroundChat } = useTabs();
  const [binding, setBinding] = useState(null);
  const current = useRef();
  current.current = { tabs, activeTab, binding };
  useEffect(() => {
    if (!api) return;
    let creating = false;
    async function create(tab, project, key) {
      if (creating) return;
      creating = true;
      try {
        if (!tab.modelId) throw new Error('Choose a model before creating a chat.');
        const id = crypto.randomUUID();
        await window.memoryPalace.getOrCreateSession(id, tab.modelId, project);
        const row = await window.memoryPalace.moveSession(id, 'Floating');
        openBackgroundChat(row);
        if (current.current.binding?.key === key) api.open(id);
      } catch (error) {
        if (key) api.state({ key, error:error.message });
        else console.warn('Companion could not create a chat', error.message);
      } finally { creating = false; }
    }
    const summon = (id, restore = false) => {
      const target = current.current.tabs.find(t => t.sessionId === id && t.view === 'chat')
        ?? (!restore && (current.current.activeTab?.view === 'chat' ? current.current.activeTab :
          current.current.tabs.find(t => t.view === 'chat')));
      if (target?.view === 'chat') api.open(target.sessionId, restore);
      else if (!restore && current.current.activeTab) void create(current.current.activeTab, null);
    };
    const off = [api.subscribe('attached', setBinding), api.subscribe('summon', id => summon(id)),
      api.subscribe('restore', id => summon(id, true)),
      api.subscribe('command', async ({ key, type, value }) => {
        const attached = current.current.binding;
        if (key !== attached?.key) return;
        const tab = current.current.tabs.find(t => t.sessionId === attached.id);
        if (!tab) return;
        if (type === 'allModels') {
          activateTab(tab.id);
          modals?.openModelSelector();
          return;
        }
        if (type === 'reveal') return activateTab(tab.id);
        if (type === 'new') await create(tab, value === 'workspace' ? tab.projectId : null, key);
      })];
    api.init();
    return () => off.forEach(fn => fn());
  }, [api, activateTab, openBackgroundChat, modals]);
  useEffect(() => {
    if (binding && !tabs.some(t => t.sessionId === binding.id && t.view === 'chat'))
      api.detach(binding.key);
  }, [binding, tabs, api]);
  return binding;
}
