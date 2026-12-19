# Usage, costs, and pricing

**Settings → Usage & Costs** has **Overview**, **Cloud spending**, and **Records & pricing**.

## Overview

Token usage shows prompt/gross input, cached input, uncached input, cache writes, completion, reasoning where available, total tokens, and turns. It has its own Project, Group by, History window, Model, and refresh controls. These are distinct from the spending dashboard's date/provider/model/workspace filters; check the relevant panel's filters when totals differ.

## Cloud spending

Filter by date range, timeline grouping, provider, model, and workspace; Custom range uses UTC From/To. Refresh requests updated recorded data. Views include priced spend, estimates, provider-reported charges, cloud tokens, billable turns, cache savings, unknown-cost turns, completeness, timeline, and provider/model breakdowns. Select a model for detailed token/cost evidence and rate snapshots.

## Records & pricing

Inspect where usage originated, grouped attribution, detailed usage records, and historical pricing snapshots. Tables paginate; one page is not all recorded activity. Sub-agent cost is attributed to its parent conversation and counted once. Automatic approval reviews have separate usage records attributed to the owning conversation; reported tokens and available cost estimates are retained in the review audit data. The response footer’s **Task activity → Automatic review history** shows outcomes, models, and reasons. Following the chat model still makes a separate review request. Records do not load conversation message content merely to display usage.

## Why are values missing or different from my invoice?

Provider telemetry varies. Unknown usage/cost remains unknown; a dash does not mean zero. A ≥ indicator signals incomplete coverage. Reported provider charges take precedence over estimates. Rate-based estimates depend on recorded prices and known token categories, not necessarily the provider's final billing adjustments. Time buckets use UTC, so local-day totals may differ.

Cached input can cost less than uncached input; cache writes can also have charges. Reasoning/output categorization varies by provider. Recorded local tokens do not imply a cloud bill. Filters, incomplete requests, retention, missing telemetry, and price availability can explain differences; inspect evidence instead of inventing exact costs.

## Retention

**Settings → Storage & Data → Token history retention** offers **Indefinitely** (no automatic age-based deletion) or 1, 3, 6, or 12 months. The usage chart’s history window is separate from retention. Switching to a limited period deletes older records; previously deleted history cannot be restored. Recovery history retention is a separate setting. Do not describe this dashboard as a provider invoice or claim it can reconstruct information never reported/recorded.

Sources: src/components/settings/usage/UsageCostsDashboard.jsx; src/components/settings/TokenHistory.jsx; docs/cloud-spending-dashboard-report.md; docs/cloud-cost-estimation-report.md.
