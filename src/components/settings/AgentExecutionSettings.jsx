import React, {useState} from "react";
import { LuBot } from "react-icons/lu";
import { SettingsCard } from "./SettingsSection";
import DelegationRoleModels from "../DelegationRoleModels";
import SubagentModelSelect from "../SubagentModelSelect";
import SubagentBudgetSettings from "../SubagentBudgetSettings";
export default function AgentExecutionSettings() {
const [revision,setRevision]=useState(0);
return (
			<SettingsCard
				icon={LuBot}
				title="Sub-agents"
				description="Use the chat model or choose a separate model for delegated tasks. Choose models for Research, Workspace Worker, and Reviewer roles, with optional separate Crew settings."
			>
				<div className="space-y-3">
					<SubagentModelSelect onSaved={()=>setRevision(value=>value+1)}/>
					<DelegationRoleModels key={revision}/>
                    <SubagentBudgetSettings />
				</div>
			</SettingsCard>

);
}
