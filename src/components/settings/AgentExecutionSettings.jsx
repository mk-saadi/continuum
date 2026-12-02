import React from "react";
import { LuBot } from "react-icons/lu";
import { SettingsCard } from "./SettingsSection";
import SubagentModelSelect from "../SubagentModelSelect";
import SubagentBudgetSettings from "../SubagentBudgetSettings";
export default function AgentExecutionSettings() {
return (
			<SettingsCard
				icon={LuBot}
				title="Sub-agents"
				description="Use the chat model or choose a separate model for delegated tasks. Sub-agents are always read-only."
			>
				<div className="space-y-3">
					<SubagentModelSelect />
					<SubagentBudgetSettings />
				</div>
			</SettingsCard>

);
}
