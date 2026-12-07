/**
 * Pure helpers for what the endpoint can do with the current settings: the
 * effective role floor and the chat page's ChatStatus.
 */
import { ROLE_LEVEL, type ChatStatus, type ProviderSettings, type RoleName } from "../types.ts";

/** The higher of the package floor and the settings floor. Settings can raise it, never lower it. */
export const effectiveMinRole = (floor: RoleName, settings: ProviderSettings | null): RoleName =>
	settings && ROLE_LEVEL[settings.minRole] > ROLE_LEVEL[floor] ? settings.minRole : floor;

export interface StatusInput {
	settings: ProviderSettings | null;
	hasAiBinding: boolean;
	/** Whether the key store reports a key; ignored for providers without one. */
	keySet: boolean;
	/** Reasons are only shown to people who can fix them (plugins:manage). */
	canManage: boolean;
}

type Reason = NonNullable<ChatStatus["reason"]>;

const unconfiguredReason = (input: StatusInput): Reason | null => {
	if (!input.settings) return "no-settings";
	if (input.settings.provider === "workers-ai") return input.hasAiBinding ? null : "no-binding";
	return input.keySet ? null : "no-key";
};

export const chatStatus = (input: StatusInput): ChatStatus => {
	const reason = unconfiguredReason(input);
	if (reason === null) return { configured: true };
	return input.canManage ? { configured: false, reason } : { configured: false };
};
