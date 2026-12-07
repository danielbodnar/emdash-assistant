/**
 * The chat endpoint's path, from the client options module the Astro
 * integration serves. That module holds only ClientOptions, so no env var
 * names or repo details end up in the admin bundle.
 */
import options from "virtual:emdash-assistant/client";

export const chatPath: string = options.chatPath;
/** The injected plugin tool catalog endpoint (admin only). */
export const pluginToolsPath: string = options.pluginToolsPath;
