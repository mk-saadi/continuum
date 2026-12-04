import { useActiveEffect } from "../context/ViewActivity.jsx";
import React, { useState } from "react";
import Tooltip from "./Tooltip.jsx";
import { LuInfo, LuNetwork } from "react-icons/lu";
import { SelectField } from "./FormControls";
import { SettingsCard, SettingsMessage } from "./settings/SettingsSection";

export default function WorkspaceNetworkSettings({ embedded = false } = {}) {
	const [policy, setPolicy] = useState("standard_outbound");
	const [status, setStatus] = useState(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	useActiveEffect(() => {
		let active = true;
		Promise.all([window.api.getConfig(), window.api.getWorkspaceNetworkStatus()])
			.then(([config, readiness]) => {
				if (active) {
					setPolicy(config.workspaceNetwork.policy);
					setStatus(readiness);
				}
			})
			.catch((e) => {
				if (active) { console.error('Workspace networking status:', e); setError('Networking status could not be read. See developer diagnostics.'); }
			});
        const timer = setInterval(() => {
            window.api.getWorkspaceNetworkStatus().then(readiness => {
                if (!active) return;
                setStatus(readiness);
                if (readiness.effectivePolicy) setPolicy(readiness.effectivePolicy);
            }).catch(e => {
                if (active) {
                    console.error('Workspace networking status:', e);
                    setStatus({ available: false, code: 'NETWORK_STATUS_UNAVAILABLE', message: 'Networking status could not be read. See developer diagnostics.' });
                }
            });
        }, 2000);
		return () => {
            clearInterval(timer);
			active = false;
		};
	}, []);
	async function save(value) {
        if (value === 'trusted_development' && (!status?.available || status?.protectedConsentAvailable === false)) {
            setError(status?.protectedConsentAvailable === false ? 'OS-protected settings storage is required for elevated networking.' : status?.message || 'Elevated networking is unavailable in this build.');
            return;
        }
		setBusy(true);
		setError("");
		try {
			const config = await window.api.setWorkspaceNetwork({ version: 3, policy: value });
			setPolicy(config.workspaceNetwork.policy);
            setStatus(await window.api.getWorkspaceNetworkStatus());
		} catch (e) {
			console.error('Workspace networking:', e);
			setStatus(await window.api.getWorkspaceNetworkStatus());
			setError('Networking could not be changed. See the status below and developer diagnostics.');
		} finally {
			setBusy(false);
		}
	}
	const elevatedAvailable = status?.available && status?.protectedConsentAvailable !== false;
	return (
		<SettingsCard
            embedded={embedded}
			icon={LuNetwork}
			title="Workspace Write Networking"
			description={embedded ? undefined : "Network access for all Workspace Write chats."}
		>
			<SelectField
				label="Terminal networking"
				value={policy}
				disabled={!status || busy || status.code === 'NETWORK_STATUS_UNAVAILABLE'}
				onChange={(e) => save(e.target.value)}
			>
				<option value="standard_outbound">Public internet (default)</option>
				<option value="isolated">No internet</option>
				<option
					value="trusted_development"
					disabled={!elevatedAvailable}
				>
					Elevated · local & private networks
				</option>
			</SelectField>
            <p className="mt-2 text-xs text-[var(--text-secondary)]">
              {status?.code === 'NETWORK_STATUS_UNAVAILABLE' ? 'Network status unavailable.' : policy === 'isolated' ? 'Terminal internet is blocked.' : policy === 'trusted_development' ? 'Allows public, host-local, and private network access. File and process limits still apply.' : 'Public internet only. Host-local and private networks are blocked.'}
            </p>
            {status?.protectedConsentAvailable === false && <p className="mt-2 text-xs">Elevated access requires protected settings storage.</p>}
            {status?.available === false && <p className="mt-2 text-xs">{status.message || 'Networking unavailable in this build.'}</p>}
            {status && <Tooltip placement="top" content={
              <div className="max-w-72 space-y-1">
                {status.build && <p>{status.build}</p>}
                <p>{status.available ? 'Network checks passed.' : 'Network checks unavailable.'} Elevated access requires one-time consent.</p>
                {policy === 'trusted_development' && <p>{status.operational ? 'Authorized sandbox active.' : 'No active sandbox.'}</p>}
              </div>
            }>
              <button type="button" className="ui-secondary-button material-control sk-button mt-2 inline-flex cursor-pointer items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                <LuInfo size={13} aria-hidden="true" /> Technical details
              </button>
            </Tooltip>}

			<SettingsMessage>{error}</SettingsMessage>
		</SettingsCard>
	);
}
