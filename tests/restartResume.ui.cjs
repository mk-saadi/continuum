// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/reasoningSettings.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
const watchdog = setTimeout(() => { console.error("Resume UI assertions timed out"); app.exit(1); }, 15000);
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'reasoning-ui-'));
  let verified = false;
  const window = new BrowserWindow({ show: true, webPreferences: { sandbox: true, backgroundThrottling: false } });
  window.webContents.on("render-process-gone", (_event, details) => { console.error("Renderer exited", details); app.exit(1); });
  try {
    await esbuild.build({ stdin: { contents: `
      import React from 'react';
      import { ToastProvider } from 'react-toast-master';
      import { createRoot } from 'react-dom/client';
      import ModelSettingsModal from './src/components/ModelSettingsModal';
      import EngineIdleSettings from './src/components/EngineIdleSettings';
      import { ChatInterface } from './src/components/main-app/ChatInterface';
      const root = createRoot(document.getElementById('root'));
      window.requests = [];
      window.unhandled = []; window.addEventListener('unhandledrejection', event => window.unhandled.push(String(event.reason)));
      window.capReads = [];
      window.reasoningWrites = [];
      window.savedReasoning = new Map();
      window.api = {
        getEffectiveSettings: async () => ({ effective: {}, params: {} }),
        getSessionPlan: async () => null,
        getKeyboardShortcuts: async () => [],
        getConfig: async () => ({ engineIdleTimeoutMinutes: window.idle ?? -1 }),
        setEngineIdleTimeout: async value => { window.idle = value; return { engineIdleTimeoutMinutes: value }; },
        getSessionAgent: async () => null,
        getModelLoadConfig: async () => ({ config: { contextLength: 8192, threads: 4, evalBatch: 2048, physicalBatch: 512, parallel: 1, gpuOffload: 'auto', flashAttention: 'auto', cacheTypeK: 'f16', cacheTypeV: 'f16', mlock: false }, remembered: false }),
        launchEngine: async (_id, config) => { window.launched = config; return { success: true }; },
        getReasoningCapabilities: async ({ sessionId, modelId, activeChatProvider }) => {
          window.capReads.push({ sessionId, modelId, activeChatProvider });
          const cloud = activeChatProvider?.type === 'cloud';
          let caps;
          if (modelId === 'plain') {
            caps = { family: 'local', source: 'local-metadata', reasoning: false, efforts: [], canDisable: false,
              budget: { supported: false, min: null, max: null } };
          } else if (cloud) {
            caps = { family: 'openrouter', source: 'provider-metadata', reasoning: true, efforts: ['low', 'high'],
              canDisable: false, budget: { supported: true, min: 1024, max: 8192 } };
          } else {
            caps = { family: 'local', source: 'local-metadata', reasoning: true, efforts: ['low', 'medium', 'high'],
              canDisable: true, budget: { supported: false, min: 0, max: null } };
          }
          const saved = window.savedReasoning.get(sessionId || modelId) || { thinkingBudget: -1, reasoningEffort: null };
          let effective = { mode: 'auto', effort: null, budget: null };
          if (saved.thinkingBudget === 0) effective = { mode: 'off', effort: null, budget: null };
          else if (saved.thinkingBudget > 0) effective = { mode: 'budget', effort: null, budget: saved.thinkingBudget };
          else if (saved.reasoningEffort) effective = { mode: 'effort', effort: saved.reasoningEffort, budget: null };
          return { ...caps, effective, unsupported: false, warnings: [], settings: saved };
        },
        saveSamplingParams: async (sessionId, modelId, params) => {
          window.savedReasoning.set(sessionId, { thinkingBudget: params.thinking_budget, reasoningEffort: params.reasoning_effort });
          window.reasoningWrites.push({ sessionId, modelId, ...params });
        },
        saveProfileSettings: async (modelId, params) => {
          window.savedReasoning.set(modelId, { thinkingBudget: params.thinkingBudget, reasoningEffort: params.reasoningEffort });
          window.reasoningWrites.push({ modelId, ...params });
        },
      };
      window.chatAPI = { onEvent: () => () => {}, run: async request => { window.requests.push(request); return { text: 'OK' }; } };
      const saved = { id: 42, role: 'assistant', status: 'interrupted', stopReason: 'unknown',
        run_id: 'saved-run', content: 'Saved progress', executionSteps: [] };
      const palace = { sessionId: 'chat', setSessionId(id) { window.newSession = id; }, setDraftTokens() {}, schedule() {}, refresh: async () => {},
        prepareMessages: async () => { throw new Error('Resume must not create a user prompt'); },
        finishMessage: async () => ({ ...saved, status: 'completed', content: 'OK' }),
        api: { getAllSessions: async () => [], getOrCreateSession: async () => ({}),
          loadSession: async () => { console.log('Restored saved fixture'); return { messages: [saved] }; }, getCoreMemories: async () => [] },
      };
      window.renderLoad = () => root.render(<ModelSettingsModal model={{ id: 'model', name: 'Model' }} onClose={() => {}} onLoaded={() => {}} />);
      window.renderIdle = () => root.render(<EngineIdleSettings />);
      const models = [{ id: 'model', reasoningEfforts: ['low', 'medium', 'high'] }, { id: 'plain' }];
      window.renderChat = (selectedModel = 'model', engineRunning = true, activeChatProvider = { type: 'local' }) =>
        root.render(<ToastProvider><ChatInterface renderWorkspace={({startProjectChat}) => { window.startProjectChat = startProjectChat; return null; }} tabSaved tabActive models={models} selectedModel={selectedModel} engineRunning={engineRunning}
          activeChatProvider={activeChatProvider} baseUrl="http://localhost" palace={palace} /></ToastProvider>);
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true, loader: { '.css': 'empty', '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'),
      define: { 'process.env.NODE_ENV': '"test"' }, plugins: [{ name: 'unrelated-chat-children', setup(build) {
        build.onResolve({ filter: /\/(RightSidebar|AssistantAvatar|MessageActions|ChatMessage|ChatHistory)(\.jsx)?$/ }, args => ({ path: args.path, namespace: 'stub' }));
        build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default function Stub() { return null; } export function MessageContextStatus() { return null; } export function ProgressText() { return null; }' }));
      } }] });
    await fs.writeFile(path.join(directory, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    window.webContents.on('console-message', (_event, _level, message) => console.log(message));
    await window.loadFile(path.join(directory, 'index.html'));
    console.log('Starting resume UI assertions');
    await window.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      window.renderChat('cloud:fixture:model', false, {type:'cloud',provider:'fixture',model:'model'});
      console.log('Rendered chat');
      await wait(600);
      console.log('Inspecting resume control');
      const resume = [...document.querySelectorAll('button')].find(button => button.textContent.includes('Resume saved run'));
      if (!resume) throw new Error('Resume control missing: ' + document.body.textContent.slice(-1500));
      resume.click();
      await wait(800);
      if (window.requests.length !== 1) throw new Error('Resume did not reach the chat request: ' + JSON.stringify(window.unhandled));
      if (window.requests[0].resumeMessageId !== 42) throw new Error('Original response identity lost');
      if (window.unhandled.length) throw new Error(window.unhandled.join(' / '));
      await window.startProjectChat('fixture-project', 'Next task', 'read_only');
      if (!window.newSession || window.newSession === 'chat') throw new Error('New chat remained blocked after resume');
    })()`);
    verified = true; clearTimeout(watchdog);
    console.log('Rendered resume preserved the response ID and released the lock for a new chat.');
  } catch (error) { console.error(error); app.exit(1); } finally { clearTimeout(watchdog); await fs.rm(directory, { recursive: true, force: true }); window.destroy(); }
}).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
