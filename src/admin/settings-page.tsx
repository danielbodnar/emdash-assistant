/**
 * The Assistant settings page (`/settings`). The shell in `settings/shell.tsx`
 * holds the section navigation and loads each section; provider settings are
 * the General section (`settings/general-section.tsx`).
 */
import SettingsShell from "./settings/shell.tsx";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./assistant.css";

const SettingsPage = () => <SettingsShell />;

export default SettingsPage;
