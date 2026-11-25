import React from "react";
import "./engineLog.css";
export default function ModelLoadProgress({ label = "Loading model", className = "", progress }) {
  const value = Math.max(0, Math.min(100, Number(progress) || 0));
  return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} className={`model-load-track ${className}`}><span style={{ width: `${value}%` }} /></div>;
}
