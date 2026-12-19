import React, { useEffect, useRef, useState } from "react";
import { ToastProvider, useToast } from "react-toast-master";
import "../../styles/app-toast.css";

// An isolated provider keeps ordinary notifications from dismissing an
// unanswered approval via the package's latest-toast dismissal API.
export default function ToolApprovalToast({ approval }) {
	return (
		<ToastProvider>
			<ApprovalNotification approval={approval} />
		</ToastProvider>
	);
}

function ApprovalNotification({ approval }) {
	const { toastMaster, hideToast } = useToast();
	useEffect(() => {
		// Deferring also prevents duplicate notifications in React StrictMode.
		const timer = setTimeout(
			() =>
				toastMaster({
					type: "customStay",
					position: "top",
					transition: "down",
					custom: (
						<ApprovalCard
							approval={approval}
							onResolved={hideToast}
						/>
					),
				}),
			0,
		);
		return () => clearTimeout(timer);
	}, [approval, toastMaster, hideToast]);
	return null;
}

export function ApprovalCard({ approval, onResolved, allowDefer = false }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const cardRef = useRef(null);
	const responding = useRef(false);
	useEffect(() => {
        const element = cardRef.current;
        let shown = false;
        const mark = () => {
            if (shown || document.visibilityState === 'hidden') return;
            shown = true;
            window.chatAPI?.markToolApprovalShown?.(approval.approvalId)?.catch?.(() => { shown = false; });
        };
        if (!element) return;
        const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) mark(); });
        observer.observe(element);
        const visible = () => { observer.unobserve(element); observer.observe(element); };
        document.addEventListener('visibilitychange', visible);
        return () => { observer.disconnect(); document.removeEventListener('visibilitychange', visible); };
    }, [approval.approvalId, approval.state]);
	useEffect(() => {
		// customStay normally dismisses on Escape. An approval must stay visible
		// until an explicit decision; never leave the agent waiting invisibly.
		const keepApprovalVisible = (event) => {
			if (event.key === "Escape" && cardRef.current?.getClientRects().length) {
				event.preventDefault();
				event.stopImmediatePropagation();
			}
		};
		window.addEventListener("keydown", keepApprovalVisible, true);
		return () => window.removeEventListener("keydown", keepApprovalVisible, true);
	}, []);
	const respond = async (action) => {
		if (responding.current) return;
		responding.current = true;
		setError("");
		setBusy(true);
		try {
			await window.chatAPI.respondToToolApproval(approval.requestId, approval.approvalId, action);
            window.dispatchEvent(new Event("tool-approvals-changed"));
			onResolved();
		} catch (error) {
			setError(error.message);
			responding.current = false;
			setBusy(false);
		}
	};
	return (
		<div
			ref={cardRef}
			role="alertdialog"
			aria-busy={busy || approval.state === 'reviewing'}
			aria-labelledby={`tool-approval-title-${approval.approvalId}`}
			className="app-approval-toast sk-surface-floating material-toast-surface ui-radius-surface"
		>
			<p id={`tool-approval-title-${approval.approvalId}`} className="font-semibold text-sm">Allow {approval.casualTerminal ? "terminal tool" : approval.name}?</p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{approval.worker ? `${approval.worker.name} · ${approval.worker.role}` : 'Main agent'} · {approval.state === 'reviewing' ? 'Automatic review in progress' : 'Waiting for your decision'}</p>
            {approval.review?.reason && <p className="mt-1 text-xs">Automatic review: {approval.review.reason}</p>}
            {approval.worker?.task && <p className="mt-1 text-xs">{approval.worker.task}</p>}
            {approval.reason && <p className="mt-1 text-xs">{approval.reason}</p>}
			<pre className="sk-surface-output my-3 max-h-52 overflow-auto whitespace-pre-wrap break-all ui-radius-control bg-[var(--input)] p-3 text-xs text-[var(--text-secondary)]">
				{JSON.stringify(approval.args, null, 2)}
			</pre>
			{approval.casualTerminal && (
				<p className="text-xs">
					This tool can execute commands on your computer. Tool: {approval.name}
				</p>
			)}
			{approval.rememberable && <p className="my-2 text-xs">{approval.rememberLabel}</p>}
            {error && <p role="alert" className="my-2 text-xs text-[var(--error)]">{error}</p>}
            <div className="app-approval-actions">
                {!approval.casualTerminal && <button type="button" disabled={busy} onClick={() => respond("allow")} className="ui-secondary-button material-control sk-button material-fill sk-fill ui-radius-control px-3 py-1.5 text-xs disabled:opacity-50">Allow once</button>}
                {approval.rememberable && <>
                    <button type="button" disabled={busy} onClick={() => respond("chat")} className="ui-secondary-button material-control sk-button ui-radius-control px-3 py-1.5 text-xs disabled:opacity-50">Allow for this chat</button>
                    {!approval.chatOnly && <button type="button" disabled={busy} onClick={() => respond("project")} className="ui-secondary-button material-control sk-button ui-radius-control px-3 py-1.5 text-xs disabled:opacity-50">{approval.casualTerminal ? "Always allow" : "Always allow in this project"}</button>}
                </>}
                <button type="button" disabled={busy} onClick={() => respond("deny")} className="app-approval-deny">Deny</button>
                {allowDefer && <button type="button" disabled={busy} onClick={() => respond('defer')} className="app-approval-deny">Defer</button>}
            </div>
        </div>
    );
}
