import Tooltip from "../Tooltip.jsx";
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiZap, FiX } from 'react-icons/fi';
import { CheckboxField } from '../FormControls';

export default function ProjectSkillsCard({ project, onUpdated }) {
  const dialogRef = useRef(null);
  const [skills, setSkills] = useState([]);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (open && !dialogRef.current?.open) dialogRef.current?.showModal(); }, [open]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { window.api.listSkills().then(setSkills).catch(err => setError(err.message)); }, [project.id, open]);
  const enabled = new Set(project.enabledSkills || []);
  const active = skills.filter(skill => skill.active);
  async function action(run) {
    setBusy(true); setError('');
    try { await run(); setSkills(await window.api.listSkills()); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function toggle(id) {
    const next = enabled.has(id) ? [...enabled].filter(value => value !== id) : [...enabled, id];
    await action(async () => onUpdated(await window.api.updateProject(project.id, { enabledSkills: next })));
  }
  async function importNew(pick) {
    await action(async () => {
      const skill = pick === 'folder' ? await window.api.importSkillFolder(project.id) : await window.api.importSkill(project.id);
      if (skill) onUpdated(await window.api.getProject(project.id));
    });
  }
  return <section className="material-panel sk-panel project-panel"><h2>Project Skills <span className="projects-muted">({active.filter(skill => enabled.has(skill.id)).length})</span></h2>
    <div className="workspace-skills-list">
    {active.filter(skill => enabled.has(skill.id)).map(skill => <div key={skill.id} className="workspace-skill"><FiZap aria-hidden="true" /><div><p>{skill.title}</p>{skill.description && <Tooltip content={skill.description}><p className="projects-muted">{skill.description}</p></Tooltip>}</div></div>)}
    {!active.some(skill => enabled.has(skill.id)) && <p className="projects-muted">No active skills selected.</p>}
    </div>
    <button className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium cursor-pointer mt-4" onClick={() => setOpen(true)}>Manage Project Skills</button>
    {error && <p role="alert" className="project-error">{error}</p>}
    {open && createPortal(<dialog ref={dialogRef}
    aria-label="Manage Project Skills" className="project-skills-modal material-dialog sk-window sk-dialog sk-surface-floating m-auto w-[calc(100%-32px)] max-h-[85dvh]" onCancel={() => setOpen(false)} onClose={() => setOpen(false)} onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) setOpen(false);
    }}>
        <header className="project-skills-header"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Manage Project Skills</h3><button type="button" aria-label="Close project skills" className="project-skills-close ui-secondary-button material-control sk-button flex size-7 shrink-0 items-center justify-center cursor-pointer" onClick={() => setOpen(false)}><FiX aria-hidden="true" /></button></div>
        <p className="projects-muted mt-2">Select globally active skills for this project.</p></header>
        <div className="project-skills-body space-y-2">{active.map(skill => <CheckboxField key={skill.id} label={skill.title} hint={skill.description} checked={enabled.has(skill.id)} disabled={busy} onChange={() => toggle(skill.id)} />)}
          {!active.length && <p className="projects-muted">No globally active skills. Import one to begin.</p>}</div>
        <footer className="project-skills-footer flex flex-wrap gap-2">
          <Tooltip content="Import a .md or .zip skill file"><button className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium cursor-pointer" disabled={busy} aria-label="Import a .md or .zip skill file" onClick={() => importNew()}>Import Skill File</button></Tooltip>
          <Tooltip content="Import a folder containing SKILL.md"><button className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium cursor-pointer" disabled={busy} aria-label="Import a folder containing SKILL.md" onClick={() => importNew('folder')}>Import Skill Folder</button></Tooltip>
        </footer>
      </dialog>, document.body)}
  </section>;
}
