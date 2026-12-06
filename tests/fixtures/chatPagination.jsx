import React, { useState } from 'react';
import { applyTheme } from '../../src/lib/themes.mjs';
window.applyWelcomeTheme = () => { applyTheme(document.documentElement, 'dark'); document.documentElement.dataset.appearance = 'skeu'; };
import { createRoot } from 'react-dom/client';
import { ToastProvider } from 'react-toast-master';
import { ChatInterface } from '../../src/components/main-app/ChatInterface';

// Fresh session store per scenario. The store holds the CANONICAL messages the
// renderer loads; ChatInterface must never shorten or replace these.
const store = new Map();
let nextId = 1000;

window.chatAPI = {};
window.api = {
  listAgents: async () => [],
  getSessionAgent: async () => null,
  getEffectiveSettings: async () => ({
    effective: {
      thinkingBudget: -1,
      memoryEnabled: true,
      compactionEnabled: true,
      systemPrompt: '',
    },
    overrides: {},
    params: {},
  }),
  getAttachmentPolicy: async () => ({ accept: '*', tooltip: 'Attach files' }),
};

function createApi() {
  return {
    getAllSessions: async () => [
      { folder_name: 'Uncategorized', sessions: [...store.values()].map((session) => ({ id: session.id, project_id: session.project_id })) },
    ],
    onCompressionComplete: () => () => {},
    getOrCreateSession: async () => {},
    loadMessagePage: async (id, beforeId = null) => {
      const session = store.get(id);
      if (!session) return null;
      const end = beforeId == null ? session.messages.length : session.messages.findIndex(row => row.id === beforeId) + 1;
      const start = Math.max(0, end - 15);
      window.__messagePageRequests = (window.__messagePageRequests ?? 0) + 1;
      return { ...session, messages: session.messages.slice(start, end), nextBeforeId: start > 0 ? session.messages[start-1].id : null, hasOlder: start > 0 };
    },
    loadDisplaySession: async (id) => store.get(id),
    loadSession: async (id) => store.get(id),
    deleteMessage: async (id, messageId) => {
      const session = store.get(id);
      const retained = session.messages.filter((message) => message.id !== messageId);
      session.messages = retained;
      return retained;
    },
  };
}

function Fixture({ initialSessionId, messages, tabSaved, workspace = false, engineRunning = true, provider = "local" }) {
  const [tabActive, setTabActive] = useState(true);
  window.setChatActive = setTabActive;
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [navigationTarget, setNavigationTarget] = useState(null);
  window.navigateToMessage = messageId => setNavigationTarget({ messageId, nonce: crypto.randomUUID() });
  if (!store.has(initialSessionId)) store.set(initialSessionId, { id: initialSessionId, messages });
  window.__setSessionId = setSessionId;

  const palace = {
    api: window.__api,
    sessionId,
    setSessionId,
    enabled: false,
    limit: null,
    usage: null,
    error: null,
    toast: null,
    refresh: async () => {},
    schedule: () => {},
    setDraftTokens: () => {},
    measure: () => {},
    measured: null,
    measureError: null,
    toggle: async () => {},
    noteLivePhase: () => {},
    clearLiveTelemetry: () => {},
    liveTelemetry: null,
    turnTelemetry: null,
    contextTokens: null,
    contextMethod: 'legacy-estimate',
    contextConfidence: 'estimated',
    fallbackTokens: null,
    totalTokens: null,
    toolTokens: 0,
    pluginTokens: 0,
    mcpStatus: null,
    prepareMessages: async (text) => {
      // Mirrors the main-process contract: the model context is built from the
      // full canonical history, never from what is currently mounted.
      const session = store.get(sessionId);
      const userMessage = { id: (nextId += 1), role: 'user', content: text };
      session.messages = [...session.messages, userMessage];
      window.__inferencePrepared = { sessionId, count: session.messages.length, text };
      return session.messages.map((message) => ({ role: message.role, content: message.content }));
    },
    finishMessage: async (text) => {
      const session = store.get(sessionId);
      const message = { id: (nextId += 1), role: 'assistant', content: text };
      session.messages = [...session.messages, message];
      return message;
    },
  };

  return (
    <ChatInterface
      tabActive={tabActive}
      navigationTarget={navigationTarget}
      view="chat"
      projects={workspace ? [{id:"workspace-test",name:"Test workspace",root_path:"/tmp/workspace-test"}] : []}
      activeProjectId={workspace ? "workspace-test" : null}
      onProjects={() => {}}
      onProject={() => {}}
      onCreateProject={() => {}}
      onChat={() => {}}
      renderWorkspace={() => null}
      selectedModel="test-model"
      baseUrl="http://localhost:9999"
      activeChatProvider={{ type: provider }}
      engineRunning={engineRunning}
      activeModel={null}
      palace={palace}
      isSidebarOpen={false}
      avatarSettings={{ showAvatars: false }}
      isRightSidebarOpen={false}
      onCloseRightSidebar={() => {}}
      models={[]}
      onSelectModel={() => {}}
      onTabUpdate={() => {}}
      tabPermissionMode="ask_approval"
      tabSaved={tabSaved}
      onTabSaved={() => {}}
    />
  );
}

const root = createRoot(document.getElementById('root'));

window.renderScenario = ({ key, sessionId, messages, tabSaved = true, workspace = false, engineRunning = true, provider = "local" }) => {
  store.clear();
  nextId = 1000;
  window.__api = createApi();
  store.set(sessionId, { id: sessionId, messages, project_id: workspace ? "workspace-test" : null });
  window.__canonical = messages;
  root.render(<ToastProvider><Fixture key={key} initialSessionId={sessionId} messages={messages} tabSaved={tabSaved} workspace={workspace} engineRunning={engineRunning} provider={provider} /></ToastProvider>);
};

window.seedSession = (id, messages) => {
  store.set(id, { id, messages });
  return messages;
};

window.sessionMessageCount = (id) => store.get(id)?.messages.length ?? 0;

window.switchSession = (id) => window.__setSessionId?.(id);
