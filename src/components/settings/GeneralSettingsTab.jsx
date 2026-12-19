import React from "react";
import useHibernationDelay from "../../hooks/useHibernationDelay.js";
import {setHibernationMinutes} from "../../lib/hibernation.mjs";
import packageInfo from "../../../package.json";
import LocalTaskBackgroundSettings from "./LocalTaskBackgroundSettings.jsx";
import EnginePathSettings from "../EnginePathSettings";
import GitIdentitySettings from "../GitIdentitySettings";
import { SettingsCard } from "./SettingsSection";

// Derive the public author profile from the package repository owner.
const repositoryUrl = packageInfo.repository.url.replace(/\.git$/, "");
const authorUrl = new URL(repositoryUrl).origin + "/" + new URL(repositoryUrl).pathname.split("/").filter(Boolean)[0];
export default function GeneralSettingsTab() {
  const delay = useHibernationDelay();
  return <>
    <SettingsCard title="Tab hibernation">
      <label>Put inactive chats to sleep after <select aria-label="Tab hibernation delay" value={delay / 60000} onChange={event => setHibernationMinutes(Number(event.target.value))}>{[1,5,15,30,0].map(value => <option key={value} value={value}>{value ? `${value} minutes` : "Never"}</option>)}</select></label>
      <p className="text-xs text-[var(--text-secondary)]">Releases idle chats and browser pages from memory. Ongoing work stays awake. Sleeping websites reload when opened; unsent website forms may be lost.</p>
    </SettingsCard>
    <LocalTaskBackgroundSettings />
    <EnginePathSettings />
    <GitIdentitySettings />
    <SettingsCard title="About Continuum">
      <p className="text-xs text-[var(--text-secondary)]">Created by {packageInfo.author.name}</p>
      <a className="mt-2 inline-block text-xs text-[var(--accent)] underline" href={authorUrl} target="_blank" rel="noreferrer">{authorUrl}</a>
    </SettingsCard>
  </>;
}
