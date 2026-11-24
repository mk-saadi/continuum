import React from "react";
import { createPortal } from "react-dom";

// Utility pages share the selected chat's model controls and settings context,
// while its transcript stays mounted and hidden in the background.
export default function PageChrome({ utilityPage, host, children }) {
  return utilityPage && host ? createPortal(children, host) : children;
}
