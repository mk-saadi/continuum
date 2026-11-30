import React, { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';

// Keep output pagination and expansion available beside the tool's Copy action.
// Standalone result previews retain their original inline controls.
export const ToolContentActionContext = createContext(undefined);
export default function ToolContentActions({ children }) {
  const target = useContext(ToolContentActionContext);
  return target === undefined ? children : target ? createPortal(children, target) : null;
}
