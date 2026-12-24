# Native SVG charts

Continuum renders charts locally using a React SVG view and layout calculations adapted from OpenGhost. Chat, engine speed history, token history, and spending history share the engine. OpenGhost UI components, global styles, animation runtime, text parsers, widget catalog, and formatting prompt are not imported.

## Input and model context

Existing `json:chart` messages remain supported. The seven existing types are `bar`, `line`, `area`, `pie`, `scatter`, `radar`, and `candlestick`. The renderer additionally accepts `sankey` and `gantt`. No system prompt, tool schema, or automatic schema injection was added for this port; the new types are not yet advertised to models. Their contracts can be supplied when needed without adding the full catalog to every request.

Standard input remains `{ type, title, xAxisKey, series: [{ key, label, color }], data: [...] }`. Colors accept three- or six-digit hex values. Optional additions:

- `xTitle`, `yTitle`: axis unit/name labels.
- `stacked: true`: diverging vertical bar stacks. Positive and negative subtotals are independent.
- `horizontal: true`: horizontal bar comparison rows; do not combine with `stacked`.
- `min`, `max`: explicit value-axis bounds. Radar starts at zero.
- `scale: "log"`: explicitly request a logarithmic line/area scale with positive values.
- Scatter `data` rows can contain `color`, or `colors: { seriesKey: "#abcdef" }`, to override individual points. Series retain their color when another series is hidden.
- Pie rows can also specify `color` or `colors` for their first series.

Sankey input:

```json
{"type":"sankey","title":"Allocation","links":[{"from":"Revenue","to":"Costs","value":60},{"from":"Revenue","to":"Profit","value":40}]}
```

Sankey accepts up to 200 positive links and 80 distinct nodes. Cycles and self-links are rejected.

Gantt input (end is an exclusive boundary, not an inclusive last day):

```json
{"type":"gantt","title":"Assembly","data":[{"name":"Build","section":"Hardware","start":"2026-01-05","end":"2026-01-12"}]}
```

Gantt accepts up to 200 tasks. Dates use ISO calendar dates, timestamps with an explicit timezone, or epoch milliseconds. Optional task `tags` are `done`, `active`, `crit`, and `milestone`. `showToday: true` enables the current-day marker.

The engine does not generate model messages, save SVG into chat history, or perform network requests. Only the existing chart specification remains in conversation content. Local dashboards pass structured data directly; none of their samples are injected into model context.

## Layout and behavior

- The chart palette follows the existing light/dark chart tokens and honors explicit series colors. Containers, tooltip surfaces, and controls use Continuum styles in Flat and Skeu.
- No entrance animation, spring transitions, flowing hover highlight, or animated telemetry updates.
- Null line/area values leave gaps. Missing bars/scatter values are omitted rather than turned into zero.
- Pie categories are retained; small slices are not automatically merged.
- Radar uses a larger polygon layout with explicit scale labels, thin outlines, light fills, and no extra comparison-bar card.
- Tooltips track the actual pointer in both directions, using their measured size to flip near visible chart/pane edges. Radar inspection selects an axis throughout its plot area rather than requiring a dot hit.
- Pie labels use the available layout width without enlarging the entire SVG; Sankey labels have no text outline or shadow.
- Chart-data disclosures have a bounded, scrollable table with a sticky header. Vertical wheel gestures at the table boundary return to the containing transcript; horizontal table scrolling stays native.
- Arrow keys inspect values; Escape dismisses inspection. Chat also exposes a data disclosure. Existing token/spending accessible tables and raw-evidence tooltip semantics are retained.
- Engine history uses categorical sample spacing, including across idle gaps. Min/max samples within pixel buckets preserve peaks while bounding the path size; hover still addresses original samples. Single samples remain visible.
- Gantt can scroll horizontally in narrow panes. The renderer is SVG-based, not a high-volume canvas plotting engine.

## Source and maintenance

`src/lib/charts/vendor/openGhostLayouts.mjs` contains the selected layout functions and their dependencies from OpenGhost `diagram.js` at commit `633f7672ee2957b22c1b2980a8315e7f1a3ac611`. The MIT notice is retained in `vendor/LICENSE.OpenGhost`.

Local adaptations include structured-data entry points, Continuum font measurement and labels, eight palette slots, explicit scaling, optional rather than automatic pie grouping, missing-value gaps, diverging stacks, and scatter point colors. `chartScene.mjs` handles the data adapter, custom radar, and compact monitoring layout. `NativeChart.jsx` owns SVG primitives, responsive sizing, and inspection. No OpenGhost application globals are required.

## Flowcharts

`json:flow` uses OpenGhost's graph layout, curved edge routing, shape geometry and tangent-aligned arrowheads from the same source commit, extracted into `vendor/openGhostFlow.mjs`. Its MIT notice is shared with the chart layouts. React primitives use Continuum surfaces and colors; hovering or focusing a node highlights its connected arrows. Resize recalculates the routing. OpenGhost's animation runtime is not included.

Existing `steps` and parallel rows remain supported. New specifications can use `nodes: [{id,title,body,shape,group}]`, `edges: [{from,to,label,style}]`, `groups: [{id,title,parent}]` and `direction: "TD" | "BT" | "LR" | "RL"`. Explicit edges replace implicit adjacent-row connections; an empty edge array means no connections. Branches, merges, skipped ranks and return paths between different nodes are supported. Self-links require a separate return-path node. Limits are 64 nodes, 160 edges and 16 acyclic groups. Invalid references and unsupported shapes show an error rather than silently dropping content.

Only the existing compact flow guidance in the full rich-block prompt was replaced (640 source characters versus 660 previously). No OpenGhost prompt catalog was imported. Main-process prompt changes require an application restart.

Flow checks: `node --test tests/flowEngine.test.mjs tests/flowConnections.test.mjs` and `node_modules/.bin/electron tests/flowEngine.ui.cjs`. The UI fixture includes actual `json:flow` Markdown rendering, all four Flat/Skeu light/dark combinations, focus/hover highlighting and narrow-layout rerouting.

## Chart verification

- `node --test tests/chartInteraction.test.mjs tests/nativeCharts.test.mjs tests/tokenChart.test.mjs`
- `npm run build`
- `node_modules/.bin/electron tests/nativeCharts.ui.cjs` and `node_modules/.bin/electron tests/nativeChartTranscript.ui.cjs` after building. This isolated fixture uses actual React components, production CSS, and mock telemetry; screenshots and its report are written to a dated temporary directory. It does not launch the user's app profile or validate a live model-generated response.
