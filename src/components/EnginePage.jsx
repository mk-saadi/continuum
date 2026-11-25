import React from "react";
import { LuServer } from "react-icons/lu";
import LocalApiSettings from "./LocalApiSettings.jsx";
import EngineIdleSettings from "./EngineIdleSettings.jsx";
import WorkspaceNetworkSettings from "./WorkspaceNetworkSettings.jsx";
import ModelLoadProgress from "./ModelLoadProgress.jsx";
import TerminalLog from "./TerminalLog.jsx";
import { SettingsCard, SettingsMaterialContext } from "./settings/SettingsSection";
import "./enginePage.css";

export default function EnginePage({ engines = [], serverError, active = true }) {
  const loading = engines.filter(item => ["loading", "warming"].includes(item.contextStatus));
  const engine = engines.find(item => item.isLoaded) ?? engines[0];
  return (
    <main className="engine-page min-h-0 flex-1 overflow-hidden" aria-label="Local engine">
      <div className="engine-page-content mx-auto flex w-full max-w-[1440px] flex-1 min-h-0 flex-col gap-4 p-4 md:p-5">
        <header className="flex shrink-0 items-center gap-3">
          <div className="material-orb sk-icon-button flex size-11 items-center justify-center"><LuServer size={21} /></div>
          <div><h1 className="text-xl font-semibold">Local engine</h1><p className="mt-1 text-xs text-[var(--text-secondary)]">API, logs, and runtime settings.</p></div>
        </header>
        {loading.length > 0 && <div className="shrink-0 space-y-2" aria-live="polite">{loading.map(item => <div key={item.modelPath} className="space-y-1.5"><p className="truncate text-xs text-[var(--text-secondary)]">{item.contextStatus === "warming" ? "Warming up" : "Loading"} · {item.modelName || item.modelPath}</p><ModelLoadProgress progress={item.loadProgress} label={item.contextStatus === "warming" ? "Warming up model" : "Loading model"} /></div>)}</div>}
        <SettingsMaterialContext.Provider value={true}>
          <div className="engine-page-grid">
            <SettingsCard className="engine-page-controls min-w-0">
              <LocalApiSettings embedded />
              <EngineIdleSettings embedded />
              <WorkspaceNetworkSettings embedded />
            </SettingsCard>
            <TerminalLog engineRunning={Boolean(engine)} serverPort={engine?.port} serverError={serverError} active={active} />
          </div>
        </SettingsMaterialContext.Provider>
      </div>
    </main>
  );
}
