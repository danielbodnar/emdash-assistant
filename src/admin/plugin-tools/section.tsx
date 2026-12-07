/**
 * Plugin tools section of the Assistant settings page: which of the site's
 * other plugins' MCP tools the chat may use, and which of them ask first.
 *
 * The catalog comes from the injected endpoint (pluginToolsPath), the access
 * settings from the plugin-tools route. Every switch saves at once; a failed
 * save puts the switches back and says why.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { disablePlugin, enablePlugin, setToolAccess } from "../../plugin-tools/access.ts";
import {
	EXTENSION_ROUTES,
	pluginToolAccessSchema,
	type PluginToolAccess,
	type PluginToolCatalog,
} from "../../types.ts";
import { parseWith, requestJson } from "../api.ts";
import { pluginToolsPath } from "../config.ts";
import { createRouteClient } from "../settings/client.ts";
import { SectionHeader, StatusLine, ToggleField } from "../settings/fields.tsx";
import type { SettingsSectionProps } from "../settings/sections.ts";
import { groupByPlugin, offeredCount, pluginToolCatalogSchema, type PluginGroup } from "./view.ts";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./plugin-tools.css";

const callRoute = createRouteClient();
const fetchImpl = (input: string, init?: RequestInit) => fetch(input, init);

type Load =
	| { kind: "loading" }
	| { kind: "failed"; message: string }
	| { kind: "ready"; catalog: PluginToolCatalog };

type Status = { message: string | null; tone: "info" | "success" | "error" };

const IDLE: Status = { message: null, tone: "info" };

const PluginCard = ({
	group,
	access,
	onPlugin,
	onTool,
}: {
	group: PluginGroup;
	access: PluginToolAccess;
	onPlugin(group: PluginGroup, enabled: boolean): void;
	onTool(pluginId: string, name: string, patch: { enabled?: boolean; approval?: boolean }): void;
}) => {
	const headingId = `eda-ptools-${group.pluginId}`;
	const offered = offeredCount(group, access);
	return (
		<article className="eda-ptools__plugin" aria-labelledby={headingId}>
			<header className="eda-ptools__plugin-head">
				<h3 className="eda-ptools__plugin-name" id={headingId}>
					{group.pluginId}
				</h3>
				<p className="eda-hint">
					{offered} of {group.tools.length} {group.tools.length === 1 ? "tool" : "tools"} in the
					chat
				</p>
				<ToggleField
					label={`Let the assistant use ${group.pluginId} tools`}
					checked={group.enabled}
					onChange={(checked) => onPlugin(group, checked)}
				/>
			</header>
			<ul className="eda-ptools__tools">
				{group.tools.map((row) => (
					<li key={row.entry.name} className="eda-ptools__tool">
						<fieldset className="eda-ptools__fieldset" disabled={!group.enabled}>
							<legend className="eda-ptools__tool-name">
								<code>{row.entry.name}</code>
								{row.entry.destructive && <span className="eda-ptools__badge">Destructive</span>}
							</legend>
							{row.entry.description && (
								<p className="eda-ptools__description">{row.entry.description}</p>
							)}
							{row.entry.permission && (
								<p className="eda-hint">
									Needs the <code>{row.entry.permission}</code> permission.
								</p>
							)}
							<div className="eda-ptools__switches">
								<ToggleField
									label="Offer in the chat"
									checked={row.enabled}
									onChange={(checked) =>
										onTool(group.pluginId, row.entry.name, { enabled: checked })
									}
								/>
								<ToggleField
									label="Ask before each use"
									hint="Without it, the assistant runs this tool without asking."
									checked={row.approval}
									onChange={(checked) =>
										onTool(group.pluginId, row.entry.name, { approval: checked })
									}
								/>
							</div>
						</fieldset>
					</li>
				))}
			</ul>
		</article>
	);
};

const PluginToolsSection = ({ headingId }: SettingsSectionProps) => {
	const [load, setLoad] = useState<Load>({ kind: "loading" });
	const [access, setAccess] = useState<PluginToolAccess | null>(null);
	const [status, setStatus] = useState<Status>(IDLE);
	// Only the newest save may update the switches.
	const saveSeq = useRef(0);

	// Loads on mount and again after Try again, which sets the state back to loading.
	const loading = load.kind === "loading";
	useEffect(() => {
		if (!loading) return undefined;
		let live = true;
		void Promise.all([
			requestJson(fetchImpl, pluginToolsPath, { method: "GET" }).then((result) =>
				parseWith(pluginToolCatalogSchema, result),
			),
			callRoute(EXTENSION_ROUTES.pluginTools, { method: "GET" }, pluginToolAccessSchema),
		]).then(([catalog, stored]) => {
			if (!live) return;
			if (!catalog.ok) return setLoad({ kind: "failed", message: catalog.message });
			if (!stored.ok) return setLoad({ kind: "failed", message: stored.message });
			setAccess(stored.value);
			setLoad({ kind: "ready", catalog: catalog.value });
		});
		return () => {
			live = false;
		};
	}, [loading]);

	const save = useCallback(async (previous: PluginToolAccess, next: PluginToolAccess) => {
		const seq = ++saveSeq.current;
		setAccess(next);
		setStatus({ message: "Saving…", tone: "info" });
		const result = await callRoute(
			EXTENSION_ROUTES.pluginTools,
			{ method: "POST", body: next },
			pluginToolAccessSchema,
		);
		if (seq !== saveSeq.current) return;
		if (result.ok) {
			setAccess(result.value);
			setStatus({ message: "Saved.", tone: "success" });
		} else {
			setAccess(previous);
			setStatus({ message: `Not saved. ${result.message}`, tone: "error" });
		}
	}, []);

	const onPlugin = (group: PluginGroup, enabled: boolean) => {
		if (!access) return;
		const next = enabled
			? enablePlugin(
					access,
					group.pluginId,
					group.tools.map((row) => row.entry),
				)
			: disablePlugin(access, group.pluginId);
		void save(access, next);
	};

	const onTool = (
		pluginId: string,
		name: string,
		patch: { enabled?: boolean; approval?: boolean },
	) => {
		if (!access) return;
		void save(access, setToolAccess(access, pluginId, name, patch));
	};

	const groups = load.kind === "ready" && access ? groupByPlugin(load.catalog, access) : [];

	return (
		<section className="eda-ptools" aria-labelledby={headingId}>
			<SectionHeader
				headingId={headingId}
				title="Plugin tools"
				description="Let the assistant use tools from the site's other EmDash plugins. Each call runs with the signed-in user's permissions."
			/>
			<p className="eda-hint">
				Tools appear here only for plugins whose MCP tools are turned on in EmDash's plugin
				settings. New tools stay off until you turn them on. Tools that ask before each use are
				offered only when the approval secret is set on the Worker.
			</p>
			{load.kind === "loading" && (
				<p className="eda-loading" role="status">
					Loading plugin tools…
				</p>
			)}
			{load.kind === "failed" && (
				<div className="eda-notice" role="alert">
					<p>{load.message}</p>
					<div className="eda-actions">
						<button
							type="button"
							className="eda-button"
							onClick={() => setLoad({ kind: "loading" })}
						>
							Try again
						</button>
					</div>
				</div>
			)}
			{load.kind === "ready" && access && groups.length === 0 && (
				<div className="eda-notice">
					<p className="eda-notice__title">No plugin tools</p>
					<p>
						No other plugin exposes MCP tools right now. Turn on a plugin's MCP tools in EmDash's
						plugin settings, then come back here.
					</p>
				</div>
			)}
			{access && groups.length > 0 && (
				<div className="eda-ptools__grid">
					{groups.map((group) => (
						<PluginCard
							key={group.pluginId}
							group={group}
							access={access}
							onPlugin={onPlugin}
							onTool={onTool}
						/>
					))}
				</div>
			)}
			<StatusLine message={status.message} tone={status.tone} />
		</section>
	);
};

export default PluginToolsSection;
