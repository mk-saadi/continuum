import React from "react";
import { LuBookPlus, LuMessageCircleQuestion } from "react-icons/lu";
import { readSkillDecision } from "./PendingInteractions.jsx";

export function hasInteractionOutcome(step) {
  if (!step || typeof step !== "object") return false;
  if (step.toolName === "ask_user") return step.status === "complete" && typeof step.result === "string" && !!step.result.trim();
  if (step.toolName === "propose_skill") return !!readSkillDecision(step.id);
  return true;
}

export default function InteractionRecord({ step, request }) {
  if (!hasInteractionOutcome(step)) return null;
  const question = step.toolName === "ask_user";
  const decision = question ? null : readSkillDecision(step.id);
  const Icon = question ? LuMessageCircleQuestion : LuBookPlus;
  return (
    <div className="interaction-outcome-record" aria-label={question ? "Agent question record" : "Skill proposal record"}>
      <p className="interaction-outcome-status flex items-center gap-2">
        <Icon aria-hidden="true" className="shrink-0" />
        {question ? "Question answered" : decision === "registered" ? "Skill registered" : "Skill declined"}
      </p>
      <p className="interaction-outcome-title">{question ? request?.question || step.args?.question : step.args?.name}</p>
      <p className="interaction-outcome-detail">{question ? step.result : step.args?.description}</p>
    </div>
  );
}
