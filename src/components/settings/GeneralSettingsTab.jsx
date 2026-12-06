import React from "react";
import packageInfo from "../../../package.json";
import LocalTaskBackgroundSettings from "./LocalTaskBackgroundSettings.jsx";
import EnginePathSettings from "../EnginePathSettings";
import GitIdentitySettings from "../GitIdentitySettings";
import { SettingsCard } from "./SettingsSection";

// Derive the public author profile from the package repository owner.
const repositoryUrl = packageInfo.repository.url.replace(/\.git$/, "");
const authorUrl = new URL(repositoryUrl).origin + "/" + new URL(repositoryUrl).pathname.split("/").filter(Boolean)[0];
export default function GeneralSettingsTab() {
  return <>
    <LocalTaskBackgroundSettings />
    <EnginePathSettings />
    <GitIdentitySettings />
    <SettingsCard title="About Continuum">
      <p className="text-xs text-[var(--text-secondary)]">Created by {packageInfo.author.name}</p>
      <a className="mt-2 inline-block text-xs text-[var(--accent)] underline" href={authorUrl} target="_blank" rel="noreferrer">{authorUrl}</a>
    </SettingsCard>
  </>;
}
