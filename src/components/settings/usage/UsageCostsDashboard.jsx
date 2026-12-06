import { LuRefreshCw } from "react-icons/lu";
import React, { useEffect, useMemo, useState } from "react";
import TokenHistory from "../TokenHistory";
import AttributionView from "./AttributionView";
import ModelDetailPanel from "./ModelDetailPanel";
import ModelSpendingTable from "./ModelSpendingTable";
import PricingHistoryView from "./PricingHistoryView";
import ProviderBreakdownTable from "./ProviderBreakdownTable";
import SpendingTimeline from "./SpendingTimeline";
import { costValue, coverageLabel, savingsValue, tokenValue } from "./usageDashboardFormat.mjs";
import { SelectField, TextField } from "../../FormControls";
import { SettingsButton, SettingsIconButton, SettingsMessage } from "../SettingsSection";

const RANGES = [
	{ id: "7d", label: "Last 7 days", group: "day" },
	{ id: "30d", label: "Last 30 days", group: "day" },
	{ id: "90d", label: "Last 90 days", group: "week" },
	{ id: "all", label: "All recorded usage", group: "month" },
	{ id: "custom", label: "Custom range", group: "day" },
];

const GROUPS = [
	{ id: "day", label: "Daily" },
	{ id: "week", label: "Weekly (Monday start)" },
	{ id: "month", label: "Monthly" },
];

const TABS = [
	{ id: "overview", label: "Overview" },
	{ id: "spending", label: "Cloud spending" },
	{ id: "records", label: "Records & pricing" },
];

function MetricCard({ label, value, hint, warning = false, local = false }) {
	return (
		<div
			className="material-panel sk-panel material-metric p-3"
			data-tone={warning ? "warn" : undefined}
		>
			<p className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
				{label}
			</p>
			<p
				className={`mt-1 text-lg leading-tight font-semibold tabular-nums ${local ? "text-[var(--text-muted)]" : ""}`}
			>
				{value}
			</p>
			{hint ? (
				<p className="mt-0.5 text-[10px] leading-relaxed text-[var(--text-muted)]">{hint}</p>
			) : null}
		</div>
	);
}

function AnalyticsRow({ label, value, hint }) {
	return (
		<tr className="border-b border-[var(--border)]/60">
			<th
				scope="row"
				className="py-1.5 pr-3 text-left font-medium"
			>
				{label}
			</th>
			<td className="py-1.5 pr-3 text-right tabular-nums">{value}</td>
			<td className="py-1.5 text-[10px] text-[var(--text-muted)]">{hint}</td>
		</tr>
	);
}

function TokenAnalytics({ summary, local }) {
	const tokens = [
		["Input tokens", summary.inputTokens, summary.inputCoverage, "Prompt tokens including cached input"],
		[
			"Uncached input",
			summary.uncachedInputTokens,
			summary.uncachedInputCoverage,
			"Input billed at the full input rate",
		],
		[
			"Cached input (read)",
			summary.cachedInputTokens,
			summary.cacheReadCoverage,
			"Cache reads, usually billed at a discount",
		],
		[
			"Cache writes",
			summary.cacheWriteTokens,
			summary.cacheWriteCoverage,
			"Tokens written into the prompt cache",
		],
		[
			"Output tokens",
			summary.outputTokens,
			summary.outputCoverage,
			"Completion tokens recorded by the provider",
		],
		[
			"Reasoning tokens",
			summary.reasoningTokens,
			summary.reasoningCoverage,
			"Shown only where the provider reports them",
		],
		[
			"Total tokens",
			summary.totalTokens,
			summary.totalTokensCoverage,
			"Input + output; cache reads are already inside input",
		],
	];
	return (
		<section
			className="material-panel sk-panel p-3"
			aria-labelledby="usage-token-title"
		>
			<h3
				id="usage-token-title"
				className="text-xs font-semibold"
			>
				Token &amp; cache analytics
			</h3>
			<p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
				Cloud tokens only. Partial coverage is prefixed with “≥”; unavailable evidence is “—”, never
				zero.
			</p>
			<div className="material-flat sk-list mt-3 overflow-x-auto p-2">
				<table className="w-full min-w-[460px] text-left text-xs">
					<thead>
						<tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
							<th
								scope="col"
								className="py-2 pr-3 font-medium"
							>
								Measure
							</th>
							<th
								scope="col"
								className="py-2 pr-3 text-right font-medium"
							>
								Value
							</th>
							<th
								scope="col"
								className="py-2 font-medium"
							>
								Coverage / meaning
							</th>
						</tr>
					</thead>
					<tbody>
						{tokens.map(([label, value, coverage, hint]) => (
							<AnalyticsRow
								key={label}
								label={label}
								value={tokenValue(value, coverage, { local })}
								hint={coverage === "measured" ? hint : coverageLabel(coverage)}
							/>
						))}
						<AnalyticsRow
							label="Cache read ratio"
							value={
								summary.cacheHitRatio == null ? "—" : `${summary.cacheHitRatio.toFixed(1)}%`
							}
							hint={
								summary.cacheReadCoverage === "measured"
									? "Cached input ÷ input tokens"
									: `Cache-read coverage: ${coverageLabel(summary.cacheReadCoverage)}`
							}
						/>
						<AnalyticsRow
							label="Net cache savings"
							value={savingsValue(summary.cacheSavings, summary.savingsCoverage, { local })}
							hint={`Cache write cost ${costValue(summary.cacheWriteCost, summary.savingsCoverage, { local })} · ${coverageLabel(summary.savingsCoverage)} savings coverage`}
						/>
					</tbody>
				</table>
			</div>
			<p className="mt-3 text-[11px] text-[var(--text-muted)]">
				{local
					? "These are local inference tokens. There is no cloud charge, so cost is not applicable."
					: `${summary.billableTurns ?? 0} billable turn${summary.billableTurns === 1 ? "" : "s"} and ${summary.localTurns ?? 0} local turn${summary.localTurns === 1 ? "" : "s"}. Local turns are excluded from cloud spend.`}
			</p>
		</section>
	);
}

function SpendingOverview({ dashboard, onSelectModel }) {
	const summary = dashboard.summary;
	const localOnly = summary.billableTurns === 0 && summary.turns > 0;
	const topModels = dashboard.models.filter((row) => row.providerFamily !== "local").slice(0, 5);
	return (
		<div className="space-y-3">
			<div className="usage-spending-metrics grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
				<MetricCard
					label="Total priced spend"
					value={costValue(summary.combinedSpend, summary.costCoverage, { local: localOnly })}
					hint="Estimated rates plus authoritative provider charges. Mixed evidence."
				/>
				<MetricCard
					label="Rate-based estimate"
					value={costValue(summary.estimatedSpend, summary.estimatedCoverage, { local: localOnly })}
					hint={`${summary.estimatedTurns ?? 0} turn${summary.estimatedTurns === 1 ? "" : "s"} priced from a catalog or configured rate`}
				/>
				<MetricCard
					label="Provider-reported"
					value={costValue(summary.providerReportedSpend, summary.providerReportedCoverage, {
						local: localOnly,
					})}
					hint={`${summary.authoritativeTurns ?? 0} authoritative turn${summary.authoritativeTurns === 1 ? "" : "s"} · ${coverageLabel(summary.providerReportedCoverage)} coverage`}
				/>
				<MetricCard
					label="Cloud tokens"
					value={tokenValue(summary.totalTokens, summary.totalTokensCoverage, { local: localOnly })}
					hint={`Input ${tokenValue(summary.inputTokens, summary.inputCoverage, { local: localOnly })} · output ${tokenValue(summary.outputTokens, summary.outputCoverage, { local: localOnly })}`}
				/>
				<MetricCard
					label="Billable turns"
					value={(summary.billableTurns ?? 0).toLocaleString()}
					hint={`${summary.billableTurns ?? 0} cloud turns`}
				/>
				<MetricCard
					label="Net cache savings"
					value={savingsValue(summary.cacheSavings, summary.savingsCoverage, { local: localOnly })}
					hint="Savings are net of cache write cost; coverage is stated, never assumed."
				/>
				<MetricCard
					label="Unknown-cost turns"
					value={(summary.unknownCostTurns ?? 0).toLocaleString()}
					warning={(summary.unknownCostTurns ?? 0) > 0}
					hint={
						summary.unknownCostTurns
							? "Excluded from spend. Unknown is not zero."
							: "Every billable turn has price evidence."
					}
				/>
				<MetricCard
					label="Data completeness"
					value={coverageLabel(summary.dataCompleteness)}
					hint={`${summary.modelsUsed ?? 0} provider/model combination${summary.modelsUsed === 1 ? "" : "s"}`}
				/>
			</div>
			<SpendingTimeline
				data={dashboard.timeline}
				groupBy={dashboard.range.groupBy}
			/>
			<TokenAnalytics
				summary={summary}
				local={localOnly}
			/>
			{topModels.length ? (
				<section
					className="material-panel sk-panel p-3"
					aria-labelledby="usage-top-models-title"
				>
					<h3
						id="usage-top-models-title"
						className="text-xs font-semibold"
					>
						Top models by priced spend
					</h3>
					<ul className="mt-2 divide-y divide-[var(--border)]/60">
						{topModels.map((row) => {
							const local = row.providerFamily === "local";
							return (
								<li key={row.key}>
									<button
										type="button"
										onClick={() => onSelectModel(row)}
										className="flex w-full flex-wrap items-center justify-between gap-2 py-2 text-left text-xs hover:text-[var(--accent)]"
									>
										<span className="font-medium">{row.modelLabel ?? row.modelId ?? "Unknown model"}</span>
										<span className="text-[10px] text-[var(--text-muted)]">
											{row.providerLabel}
										</span>
										<span className="ml-auto tabular-nums">
											{costValue(row.combinedSpend, row.costCoverage, { local })}
										</span>
									</button>
								</li>
							);
						})}
					</ul>
				</section>
			) : null}
		</div>
	);
}

export default function UsageCostsDashboard() {
	const [range, setRange] = useState("30d");
	const [groupBy, setGroupBy] = useState("day");
	const [providerId, setProviderId] = useState("");
	const [modelId, setModelId] = useState("");
	const [projectId, setProjectId] = useState("");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");
	const [tab, setTab] = useState("overview");

	const [dashboard, setDashboard] = useState(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [selectedModel, setSelectedModel] = useState(null);
	const [refreshToken, setRefreshToken] = useState(0);

	const filters = useMemo(() => {
		const value = { range, groupBy, cloudOnly: tab === "spending" };
		if (providerId) value.providerId = providerId;
		if (modelId) value.modelId = modelId;
		if (projectId) value.projectId = projectId;
		if (range === "custom") {
			if (from) value.from = from;
			if (to) value.to = to;
		}
		return value;
	}, [range, groupBy, providerId, modelId, projectId, from, to, tab]);
	const filterKey = useMemo(() => JSON.stringify(filters), [filters]);

	useEffect(() => {
		let active = true;
		if (!window.api?.getSpendingDashboard) {
			setError("Open the desktop app to view spending.");
			setLoading(false);
			return () => {
				active = false;
			};
		}
		setLoading(true);
		setError("");
		window.api
			.getSpendingDashboard(filters)
			.then((value) => {
				if (active) setDashboard(value);
			})
			.catch((cause) => {
				if (active) setError(cause.message);
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, [filterKey, refreshToken]);

	useEffect(() => {
		setSelectedModel(null);
	}, [filterKey]);

	const options = dashboard?.filterOptions ?? { providers: [], models: [], projects: [] };
	useEffect(() => {
		if (tab !== "spending") return;
		if (providerId === "local") {
			setProviderId("");
			setModelId("");
		} else if (modelId && options.models.some(option => option.modelId === modelId && option.providerId === "local")
			&& !options.models.some(option => option.modelId === modelId && option.providerId !== "local")) {
			setModelId("");
		}
	}, [tab, providerId, modelId, options.models]);
	const changeRange = (value) => {
		setRange(value);
		setGroupBy(RANGES.find((item) => item.id === value)?.group ?? "day");
	};
	const resetFilters = () => {
		setRange("30d");
		setGroupBy("day");
		setProviderId("");
		setModelId("");
		setProjectId("");
		setFrom("");
		setTo("");
	};
	const selectProvider = (value) => {
		setProviderId(value);
		setTab("spending");
	};
	const openModel = (row) => {
		setSelectedModel(row);
		setTab("spending");
	};
	const hasFilters = Boolean(providerId || modelId || projectId || range !== "30d");

	return (
		<div className="usage-costs-dashboard space-y-3">
			<div
				role="tablist"
				aria-label="Usage and cost sections"
				className="ui-tab-strip"
			>
				{TABS.map((item) => (
					<button
						key={item.id}
						type="button"
						role="tab"
						id={`usage-costs-tab-${item.id}`}
						aria-controls={`usage-costs-panel-${item.id}`}
						aria-selected={tab === item.id}
						tabIndex={tab === item.id ? 0 : -1}
						onClick={() => {
							if (item.id === "spending" && providerId === "local") { setProviderId(""); setModelId(""); }
							setTab(item.id);
						}}
						onKeyDown={(event) => {
							const index = TABS.findIndex((entry) => entry.id === tab);
							if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
							event.preventDefault();
							const next =
								event.key === "ArrowRight"
									? (index + 1) % TABS.length
									: (index + TABS.length - 1) % TABS.length;
							setTab(TABS[next].id);
							document.getElementById(`usage-costs-tab-${TABS[next].id}`)?.focus();
						}}
						className="material-tab sk-tab px-3 py-2 text-xs font-medium cursor-pointer"
					>
						{item.label}
					</button>
				))}
			</div>

			<section
				className="material-panel sk-panel p-3"
				aria-labelledby="usage-filters-title"
				hidden={tab === "overview"}

			>
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div>
						<h3
							id="usage-filters-title"
							className="text-xs font-semibold"
						>
							Usage &amp; costs
						</h3>
						<p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
							Filter cloud spending and detailed records. All timestamps are UTC.
						</p>
					</div>
					<div className="flex items-center gap-2">
						<SettingsIconButton
                            label={loading ? "Refreshing usage" : "Refresh usage"}
                            tooltip="Refresh usage"
                            icon={LuRefreshCw}
                            className="sk-icon-button ui-radius-round" style={{ borderRadius: "var(--ui-radius-round)" }}
                            onClick={() => setRefreshToken(value => value + 1)}
                            disabled={loading}
                        />
						<SettingsButton
							type="button"
							onClick={resetFilters}
							disabled={!hasFilters}
						>
							Reset filters
						</SettingsButton>
					</div>
				</div>
				<fieldset className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
					<SelectField
						label="Date range"
						value={range}
						onChange={(event) => changeRange(event.target.value)}
					>
						{RANGES.map((item) => (
							<option
								key={item.id}
								value={item.id}
							>
								{item.label}
							</option>
						))}
					</SelectField>
					<SelectField
						label="Timeline grouping"
						value={groupBy}
						onChange={(event) => setGroupBy(event.target.value)}
					>
						{GROUPS.map((item) => (
							<option
								key={item.id}
								value={item.id}
							>
								{item.label}
							</option>
						))}
					</SelectField>
					<SelectField
						label="Provider"
						value={providerId}
						onChange={(event) => setProviderId(event.target.value)}
					>
						<option value="">All providers</option>
						{options.providers.filter(option => tab !== "spending" || option.providerId !== "local").map((option) => (
							<option
								key={option.providerId}
								value={option.providerId}
							>
								{option.label} · {option.familyLabel}
							</option>
						))}
					</SelectField>
					<SelectField
						label="Model"
						menuMinWidth={480}
						value={modelId}
						onChange={(event) => setModelId(event.target.value)}
					>
						<option value="">All models</option>
						{options.models.filter(option => tab !== "spending" || option.providerId !== "local").map((option) => (
							<option
								key={`${option.providerId}:${option.modelId}`}
								value={option.modelId}
							>
								{option.label} · {option.providerLabel}
							</option>
						))}
					</SelectField>
					<SelectField
						label="Workspace"
						value={projectId}
						onChange={(event) => setProjectId(event.target.value)}
					>
						<option value="">All workspaces</option>
						{options.projects.map((option) => (
							<option
								key={option.projectId}
								value={option.projectId}
							>
								{option.name}
							</option>
						))}
					</SelectField>
					{range === "custom" ? (
						<div className="grid grid-cols-2 gap-2">
							<TextField
								type="date"
								label="From (UTC)"
								value={from}
								onChange={(event) => setFrom(event.target.value)}
							/>
							<TextField
								type="date"
								label="To (UTC)"
								value={to}
								onChange={(event) => setTo(event.target.value)}
							/>
						</div>
					) : null}
				</fieldset>
				<SettingsMessage>{error}</SettingsMessage>
			</section>

			<section
				id="usage-costs-panel-overview"
				role="tabpanel"
				aria-labelledby="usage-costs-tab-overview"
				hidden={tab !== "overview"}
				tabIndex={0}
			>

					<TokenHistory
						section="usage"
						includeCosts={false}
					/>
			</section>

			{dashboard ? (
				<>
					<section
						id="usage-costs-panel-spending"
						role="tabpanel"
						aria-labelledby="usage-costs-tab-spending"
						hidden={tab !== "spending"}
						tabIndex={0}
						className="space-y-3"
					>
						<SpendingOverview dashboard={dashboard} onSelectModel={openModel} />
						<ProviderBreakdownTable providers={dashboard.providers.filter(row => row.providerId !== "local")} onSelectProvider={selectProvider} />
						<ModelSpendingTable
							models={dashboard.models.filter((row) => row.providerFamily !== "local")}
							selectedKey={selectedModel?.key ?? null}
							onSelect={setSelectedModel}
						/>
						{selectedModel ? (
							<ModelDetailPanel
								model={selectedModel}
								filters={filters}
								onClose={() => setSelectedModel(null)}
							/>
						) : (
							<p className="material-empty sk-empty material-fill sk-fill p-4 text-[11px] text-[var(--text-muted)]">
								Select a model row to inspect its timeline, token mix, coverage, and recorded
								rate snapshots.
							</p>
						)}
					</section>
					<section
						id="usage-costs-panel-records"
						role="tabpanel"
						aria-labelledby="usage-costs-tab-records"
						hidden={tab !== "records"}
						tabIndex={0}
					>
						{tab === "records" ? <div className="space-y-3"><AttributionView filters={filters} refreshToken={refreshToken} /><PricingHistoryView filters={filters} refreshToken={refreshToken} /></div> : null}
					</section>
				</>
			) : loading && tab !== "overview" ? (
				<p
					role="status"
					className="material-empty sk-empty material-fill sk-fill p-6 text-center text-[11px] text-[var(--text-muted)]"
				>
					Loading spending dashboard…
				</p>
			) : null}
			{loading && dashboard ? (
				<p
					role="status"
					className="text-[11px] text-[var(--text-muted)]"
				>
					Updating dashboard…
				</p>
			) : null}
			<p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
				Costs are aggregations of the evidence stored with each turn. Historical rows are never
				re-priced with the newest catalog. “—” means unavailable, and local inference is “Not
				applicable”, never $0.00.
			</p>
		</div>
	);
}
