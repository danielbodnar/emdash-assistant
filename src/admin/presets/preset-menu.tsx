/**
 * Slash-command menu for presets in the chat composer. Rendered inside
 * ComposerPrimitive.Root; choosing a preset fills the composer, never sends.
 *
 * assistant-ui's trigger popover does the work: typing "/" at the start of
 * the message opens a listbox of matching presets, arrows move through it,
 * Enter or Tab chooses, and Escape closes it and leaves the text. While it's
 * open the composer input carries `aria-controls` and
 * `aria-activedescendant`, so screen readers follow the highlighted option.
 *
 * The popover's keyboard handling reaches the input through
 * TriggerPopoverRoot, so the input must render inside this component: pass
 * it as `children`.
 *
 *   <ComposerPrimitive.Root>
 *     <PresetMenu presets={presets}>
 *       <ComposerPrimitive.Input />
 *     </PresetMenu>
 *   </ComposerPrimitive.Root>
 *
 * Matching follows presetMatches (command prefix, then label prefix), not
 * the adapter's substring search. Choosing removes the typed "/command" and
 * then sets the composer text to the expanded preset.
 */
import { ComposerPrimitive, unstable_useSlashCommandAdapter, useAui } from "@assistant-ui/react";
import type { TriggerAdapter } from "@assistant-ui/react";
import { useMemo } from "react";
import type { ReactNode } from "react";
import { expandPreset } from "../../presets/expand.ts";
import type { PresetSummary } from "../../types.ts";
import { presetTriggerItems, presetTriggerMatcher } from "./view.ts";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./presets.css";

export interface PresetMenuProps {
	presets: readonly PresetSummary[];
	/** The composer input, which must sit inside the menu's trigger root. */
	children?: ReactNode;
}

export const PresetMenu = ({ presets, children }: PresetMenuProps) => {
	const aui = useAui();
	const commands = useMemo(
		() =>
			presets.map((preset) => ({
				id: preset.command,
				label: `/${preset.command}`,
				description: preset.label,
				execute: () => aui.composer.setText(expandPreset(preset), { origin: "user" }),
			})),
		[presets, aui],
	);
	const slash = unstable_useSlashCommandAdapter({ commands, removeOnExecute: true });
	const adapter = useMemo<TriggerAdapter>(
		() => ({ ...slash.adapter, search: (query) => presetTriggerItems(presets, query) }),
		[slash.adapter, presets],
	);
	const matcher = useMemo(() => presetTriggerMatcher(presets), [presets]);

	return (
		<ComposerPrimitive.TriggerPopoverRoot>
			{presets.length > 0 && (
				<ComposerPrimitive.TriggerPopover
					char="/"
					matcher={matcher}
					adapter={adapter}
					className="eda-preset-menu"
					aria-label="Presets"
				>
					<ComposerPrimitive.TriggerPopover.Action
						onExecute={slash.action.onExecute}
						removeOnExecute={slash.action.removeOnExecute}
					/>
					<ComposerPrimitive.TriggerPopoverItems
						className="eda-preset-menu__items"
						aria-label="Matching presets"
					>
						{(items) =>
							items.map((item, index) => (
								<ComposerPrimitive.TriggerPopoverItem
									key={item.id}
									item={item}
									index={index}
									className="eda-preset-menu__item"
								>
									<span className="eda-preset-menu__command">{item.label}</span>
									{item.description !== undefined && (
										<span className="eda-preset-menu__label">{item.description}</span>
									)}
								</ComposerPrimitive.TriggerPopoverItem>
							))
						}
					</ComposerPrimitive.TriggerPopoverItems>
				</ComposerPrimitive.TriggerPopover>
			)}
			{children}
		</ComposerPrimitive.TriggerPopoverRoot>
	);
};
