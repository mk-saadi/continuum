import React, { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FiSidebar } from "react-icons/fi";
import { FaSlidersH } from "react-icons/fa";
import { useLeftSidebar, useRightSidebar } from "../../context/UIStateContext.jsx";

// Render the selected chat's scoped controls in the shared titlebar. Portals
// preserve per-chat sidebar state without subscribing the tab list to it.
export default function Header({ active = true, sidebarsDisabled = false }) {
  const left = useLeftSidebar();
  const right = useRightSidebar();
  const [hosts, setHosts] = useState(null);
  useLayoutEffect(() => {
    setHosts({ left: document.getElementById("titlebar-left-controls"), right: document.getElementById("titlebar-right-controls") });
  }, []);
  if (!active || !hosts?.left || !hosts?.right) return null;
  const button = "titlebar-panel-button";
  return <>
    {createPortal(<button type="button" className={button} aria-label="Toggle chat history" title="Toggle chat history" aria-controls="chat-sidebar" aria-expanded={!sidebarsDisabled && !!left?.open} disabled={sidebarsDisabled} onClick={left?.toggle}><FiSidebar /></button>, hosts.left)}
    {createPortal(<>
      <button type="button" className={button} aria-label="Toggle work panel" title="Toggle work panel" disabled={sidebarsDisabled} onClick={() => window.dispatchEvent(new Event("continuum:toggle-browser"))}><FiSidebar /></button>
      <button type="button" className={button} aria-label="Toggle chat controls" title="Toggle chat controls" aria-controls="right-sidebar" aria-expanded={!sidebarsDisabled && !!right?.open} disabled={sidebarsDisabled} onClick={right?.toggle}><FaSlidersH /></button>
    </>, hosts.right)}
  </>;
}
