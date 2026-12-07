/**
 * The Assistant page: checks the chat endpoint's status, then renders an
 * assistant-ui thread over the AI SDK chat transport.
 *
 * Tools that change the live site or the repo arrive as approval requests.
 * Approving or denying records the answer in the chat; once every approval in
 * the last step has an answer, `sendAutomaticallyWhen` sends the next request
 * so the server runs (or skips) the tool.
 *
 * Assistant text renders as markdown (markdown/markdown-text.tsx); user text
 * stays plain. Presets from the status answer appear as a "/" menu in the
 * composer.
 */
import { AssistantChatTransport, useChatRuntime } from "@assistant-ui/ai-sdk";
import {
	AssistantRuntimeProvider,
	AuiIf,
	ComposerPrimitive,
	ErrorPrimitive,
	MessagePrimitive,
	ThreadPrimitive,
	useAuiState,
} from "@assistant-ui/react";
import type { TextMessagePartProps, ToolCallMessagePartProps } from "@assistant-ui/react";
import { lastAssistantMessageIsCompleteWithApprovalResponses } from "ai";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { REQUEST_HEADERS, createAdminApi } from "./api.ts";
import type { ApiResult } from "./api.ts";
import { chatPath } from "./config.ts";
import { ApprovalDetailView } from "./approval-detail.tsx";
import { MarkdownText } from "./markdown/markdown-text.tsx";
import { PresetMenu } from "./presets/preset-menu.tsx";
import { statusView } from "./status-view.ts";
import { textSegments } from "./text.ts";
import { toolView } from "./tool-view.ts";
import type { ChatStatus, PresetSummary } from "../types.ts";
// oxlint-disable-next-line import/no-unassigned-import -- a stylesheet, bundled by Vite
import "./assistant.css";

const api = createAdminApi();

const LinkText = ({ text }: { text: string }) => (
	<>
		{textSegments(text).map((segment, i) =>
			segment.kind === "text" ? (
				<span key={i}>{segment.text}</span>
			) : (
				<a
					key={i}
					href={segment.href}
					{...(segment.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
				>
					{segment.text}
				</a>
			),
		)}
	</>
);

const TextPart = ({ text }: TextMessagePartProps) => (
	<p className="eda-text">
		<LinkText text={text} />
	</p>
);

const ToolCard = (props: ToolCallMessagePartProps) => {
	const view = toolView(props);
	const [pending, setPending] = useState<"approve" | "deny" | null>(null);
	const [failed, setFailed] = useState(false);
	const titleId = useId();
	const questionId = useId();
	const cardRef = useRef<HTMLElement>(null);

	const respond = (approved: boolean) => {
		setPending(approved ? "approve" : "deny");
		setFailed(false);
		props.respondToApproval({ approved }).then(
			() => {
				setPending(null);
				// The buttons go away with the question; keep keyboard focus on this card.
				cardRef.current?.focus();
			},
			() => {
				setPending(null);
				setFailed(true);
			},
		);
	};

	return (
		<section
			ref={cardRef}
			tabIndex={-1}
			className="eda-tool"
			data-phase={view.phase}
			aria-labelledby={titleId}
		>
			<header className="eda-tool__head">
				<h3 className="eda-tool__title" id={titleId}>
					{view.title}
				</h3>
				<span className="eda-badge" data-phase={view.phase}>
					{view.statusLabel}
				</span>
			</header>
			{view.args.length > 0 && (
				<dl className="eda-tool__args">
					{view.args.map((arg) => (
						<div key={arg.name} className="eda-tool__arg">
							<dt>{arg.name}</dt>
							<dd>{arg.value}</dd>
						</div>
					))}
				</dl>
			)}
			{view.message && <p className="eda-tool__message">{view.message}</p>}
			{view.links.length > 0 && (
				<ul className="eda-tool__links">
					{view.links.map((link) => (
						<li key={link.href}>
							<a
								href={link.href}
								{...(link.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
							>
								{link.label}
							</a>
						</li>
					))}
				</ul>
			)}
			{view.question && (
				<div className="eda-approval" role="group" aria-labelledby={questionId}>
					<p className="eda-approval__question" id={questionId}>
						{view.question}
					</p>
					{view.detail && <ApprovalDetailView detail={view.detail} />}
					<div className="eda-actions">
						<button
							type="button"
							className="eda-button eda-button--primary"
							disabled={pending !== null || !view.approvable}
							aria-describedby={questionId}
							onClick={() => respond(true)}
						>
							{pending === "approve" ? "Approving…" : "Approve"}
						</button>
						<button
							type="button"
							className="eda-button"
							disabled={pending !== null}
							aria-describedby={questionId}
							onClick={() => respond(false)}
						>
							{pending === "deny" ? "Denying…" : "Deny"}
						</button>
					</div>
					{failed && (
						<p className="eda-error" role="alert">
							Couldn't record the answer. Try again.
						</p>
					)}
				</div>
			)}
		</section>
	);
};

const UserMessage = () => (
	<MessagePrimitive.Root className="eda-msg eda-msg--user">
		<span className="eda-visually-hidden">You:</span>
		<MessagePrimitive.Parts components={{ Text: TextPart }} />
	</MessagePrimitive.Root>
);

const AssistantMessage = () => (
	<MessagePrimitive.Root className="eda-msg eda-msg--assistant">
		<span className="eda-visually-hidden">Assistant:</span>
		<MessagePrimitive.Parts components={{ Text: MarkdownText, tools: { Override: ToolCard } }} />
		<MessagePrimitive.Error>
			<ErrorPrimitive.Root className="eda-error" role="alert">
				<ErrorPrimitive.Message />
			</ErrorPrimitive.Root>
		</MessagePrimitive.Error>
	</MessagePrimitive.Root>
);

const Composer = ({ presets }: { presets: readonly PresetSummary[] }) => {
	const inputId = useId();
	const hintId = useId();
	const input = (
		<ComposerPrimitive.Input
			id={inputId}
			className="eda-input eda-composer__input"
			placeholder={
				presets.length > 0
					? "Ask about your content, or type / for a preset"
					: "Ask about your content, or ask for a draft"
			}
			submitMode="enter"
			minRows={2}
			maxRows={12}
			aria-describedby={hintId}
		/>
	);
	return (
		<ComposerPrimitive.Root className="eda-composer">
			<label htmlFor={inputId} className="eda-visually-hidden">
				Message the assistant
			</label>
			{presets.length > 0 ? <PresetMenu presets={presets}>{input}</PresetMenu> : input}
			<div className="eda-composer__bar">
				<p className="eda-hint" id={hintId}>
					Enter sends. Shift+Enter adds a line.
					{presets.length > 0 && " Type / at the start for a preset."}
				</p>
				<AuiIf condition={(s) => !s.thread.isRunning}>
					<ComposerPrimitive.Send className="eda-button eda-button--primary">
						Send
					</ComposerPrimitive.Send>
				</AuiIf>
				<AuiIf condition={(s) => s.thread.isRunning}>
					<ComposerPrimitive.Cancel className="eda-button">Stop</ComposerPrimitive.Cancel>
				</AuiIf>
			</div>
		</ComposerPrimitive.Root>
	);
};

const Thread = ({ presets }: { presets: readonly PresetSummary[] }) => (
	<ThreadPrimitive.Root className="eda-thread">
		<ThreadPrimitive.Viewport className="eda-viewport">
			<AuiIf condition={(s) => s.thread.isEmpty}>
				<div className="eda-empty">
					<p>
						Ask about your site's content, or ask for a draft. Publishing, code changes and MCP
						tools that change things wait for your approval.
					</p>
				</div>
			</AuiIf>
			<RunningLog>
				<ThreadPrimitive.Messages>
					{({ message }) => (message.role === "user" ? <UserMessage /> : <AssistantMessage />)}
				</ThreadPrimitive.Messages>
			</RunningLog>
		</ThreadPrimitive.Viewport>
		<Composer presets={presets} />
	</ThreadPrimitive.Root>
);

/** A polite live region, busy while a reply streams so screen readers announce it once. */
const RunningLog = ({ children }: { children: ReactNode }) => {
	const running = useAuiState((s) => s.thread.isRunning);
	return (
		<div className="eda-log" role="log" aria-live="polite" aria-busy={running}>
			{children}
		</div>
	);
};

const Chat = ({ api: path, presets }: { api: string; presets: readonly PresetSummary[] }) => {
	const transport = useMemo(
		() =>
			new AssistantChatTransport({
				api: path,
				headers: { ...REQUEST_HEADERS },
				credentials: "same-origin",
			}),
		[path],
	);
	const runtime = useChatRuntime({
		transport,
		sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
	});
	return (
		<AssistantRuntimeProvider runtime={runtime}>
			<Thread presets={presets} />
		</AssistantRuntimeProvider>
	);
};

const ChatPage = () => {
	const [status, setStatus] = useState<ApiResult<ChatStatus> | null>(null);
	useEffect(() => {
		let live = true;
		api.chatStatus(chatPath).then((result) => {
			if (live) setStatus(result);
		});
		return () => {
			live = false;
		};
	}, []);
	const view = statusView(status);
	// A new key remounts the chat, which starts an empty conversation.
	const [conversation, setConversation] = useState(0);
	const presets = status?.ok ? (status.value.presets ?? []) : [];

	return (
		<div className="eda-page eda-page--chat">
			<header className="eda-page__head">
				<h1 className="eda-page__title">Assistant</h1>
				{view.kind === "ready" && (
					<button
						type="button"
						className="eda-button"
						onClick={() => setConversation((n) => n + 1)}
					>
						New conversation
					</button>
				)}
			</header>
			{view.kind === "loading" && (
				<p className="eda-loading" role="status">
					Checking the assistant…
				</p>
			)}
			{view.kind === "blocked" && (
				<div className="eda-notice" role="status">
					<h2 className="eda-notice__title">{view.title}</h2>
					<p>{view.body}</p>
					{view.settingsHref && (
						<p>
							<a className="eda-button eda-button--primary" href={view.settingsHref}>
								Open assistant settings
							</a>
						</p>
					)}
					{view.signInHref && (
						<p>
							<a className="eda-button eda-button--primary" href={view.signInHref}>
								Sign in
							</a>
						</p>
					)}
				</div>
			)}
			{view.kind === "ready" && <Chat key={conversation} api={chatPath} presets={presets} />}
		</div>
	);
};

export default ChatPage;
