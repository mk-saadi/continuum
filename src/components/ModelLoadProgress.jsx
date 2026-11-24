import React from "react";
import "./engineLog.css";
export default function ModelLoadProgress({ label = "Loading model", className = "" }) {
  return <div role="progressbar" aria-label={label} aria-valuetext={label} className={`model-load-track ${className}`}><span /></div>;
}
