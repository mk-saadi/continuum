import React, { useState } from "react";
import { useModalActions } from "../context/UIStateContext.jsx";
import { LuServer } from "react-icons/lu";
import LocalApiSettings from "./LocalApiSettings.jsx";
import EngineIdleSettings from "./EngineIdleSettings.jsx";
import WorkspaceNetworkSettings from "./WorkspaceNetworkSettings.jsx";
import TerminalLog from "./TerminalLog.jsx";
import { SettingsButton, SettingsCard, SettingsMaterialContext } from "./settings/SettingsSection";
import "./enginePage.css";
import EngineDashboard from "./EngineDashboard.jsx";

export default function EnginePage({ engines = [], serverError, active = true }) {
  const actions = useModalActions();
  const [unloading, setUnloading] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  async function unload(paths) {
    setUnloading(true); setActionError(''); setActionNotice('');
    try {
      // Use the existing lifecycle guard for active requests on every engine.
      const results = await Promise.allSettled(paths.map(path => window.api.unloadEngine(path)));
      const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason?.message || 'Could not unload model'] : result.value?.success === false ? [result.value.error || 'Could not unload model'] : []);
      setActionError(errors.join('; '));
      if (results.some(result => result.status === 'fulfilled' && result.value?.deferred)) setActionNotice('Models with active replies will unload when those replies finish.');
    } finally { setUnloading(false); }
  }
  const engine = engines.find(item => item.isLoaded) ?? engines[0];
  return (
    <main className="engine-page text-[var(--text-primary)] min-h-0 flex-1 overflow-hidden" aria-label="Local engine">
      <div className="engine-page-content mx-auto flex w-full max-w-[1440px] flex-1 min-h-0 flex-col gap-4 p-4 md:p-5">
        <header className="engine-page-heading flex shrink-0 items-center gap-3">
          <div className="ui-page-heading-icon" aria-hidden="true"><LuServer size={18} /></div>
          <div><h1 className="text-xl font-semibold text-[var(--text-primary)]">Local engine</h1><p className="mt-1 text-xs text-[var(--text-secondary)]">API, logs, and runtime settings.</p></div>
          <div className="engine-page-actions"><SettingsButton onClick={actions?.openModelSelector}>Load model</SettingsButton><SettingsButton disabled={!engines.length || unloading} onClick={() => unload(engines.map(item => item.modelPath))}>Unload all models</SettingsButton></div>
        </header>
        {actionError && <p role="alert" className="text-xs text-[var(--error)]">{actionError}</p>}
        {actionNotice && <p role="status" className="text-xs text-[var(--text-secondary)]">{actionNotice}</p>}
        <EngineDashboard engines={engines} active={active} onUnload={path => unload([path])} unloading={unloading} />
        <SettingsMaterialContext.Provider value={true}>
          <div className="engine-page-grid">
            <SettingsCard className="engine-page-controls min-w-0">
              <LocalApiSettings embedded engines={engines} />
              <EngineIdleSettings embedded />
              <WorkspaceNetworkSettings embedded />
            </SettingsCard>
            <TerminalLog engines={engines} engineRunning={Boolean(engine)} engineCount={engines.length} serverPort={engine?.port} serverError={serverError} active={active} />
          </div>
        </SettingsMaterialContext.Provider>
      </div>
    </main>
  );
}
