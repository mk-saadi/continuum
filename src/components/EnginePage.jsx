import React from "react";
import { LuServer } from "react-icons/lu";
import LocalApiSettings from "./LocalApiSettings.jsx";
import EngineIdleSettings from "./EngineIdleSettings.jsx";
import WorkspaceNetworkSettings from "./WorkspaceNetworkSettings.jsx";
import TerminalLog from "./TerminalLog.jsx";
import { SettingsCard, SettingsMaterialContext } from "./settings/SettingsSection";
import "./enginePage.css";
import EngineDashboard from "./EngineDashboard.jsx";

export default function EnginePage({ engines = [], serverError, active = true }) {
  const engine = engines.find(item => item.isLoaded) ?? engines[0];
  return (
    <main className="engine-page text-[var(--text-primary)] min-h-0 flex-1 overflow-hidden" aria-label="Local engine">
      <div className="engine-page-content mx-auto flex w-full max-w-[1440px] flex-1 min-h-0 flex-col gap-4 p-4 md:p-5">
        <header className="flex shrink-0 items-center gap-3">
          <div className="ui-page-heading-icon" aria-hidden="true"><LuServer size={18} /></div>
          <div><h1 className="text-xl font-semibold text-[var(--text-primary)]">Local engine</h1><p className="mt-1 text-xs text-[var(--text-secondary)]">API, logs, and runtime settings.</p></div>
        </header>
        <EngineDashboard engines={engines} active={active} />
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
