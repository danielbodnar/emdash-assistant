/**
 * The full input of a gated tool call, shown on its approval card: every file
 * path and its whole contents for a code change, and the entry's title,
 * collection, id and revision for publish and unpublish, and the whole input
 * as JSON for an MCP or plugin tool. Text renders as text, never as markup or
 * markdown, so what the user reads is what runs.
 */
import type { ApprovalDetail } from "./tool-view.ts";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const ApprovalDetailView = ({ detail }: { detail: ApprovalDetail }) => {
	if (detail.kind === "input") {
		return (
			<div className="eda-approval__code">
				<p className="eda-hint">The whole input the tool receives:</p>
				<pre className="eda-approval__content" tabIndex={0} aria-label="Tool input">
					<code>{detail.json}</code>
				</pre>
			</div>
		);
	}
	if (detail.kind === "entry") {
		return (
			<dl className="eda-approval__entry">
				<div>
					<dt>Title</dt>
					<dd>{detail.title === null || detail.title === "" ? "(untitled)" : detail.title}</dd>
				</div>
				<div>
					<dt>Collection</dt>
					<dd>{detail.collection}</dd>
				</div>
				<div>
					<dt>Entry</dt>
					<dd>
						<code>{detail.id}</code>
					</dd>
				</div>
				{detail.rev !== null && (
					<div>
						<dt>Revision</dt>
						<dd>
							<code>{detail.rev}</code>
						</dd>
					</div>
				)}
			</dl>
		);
	}
	return (
		<div className="eda-approval__code">
			<p className="eda-approval__notice">{detail.notice}</p>
			<h4 className="eda-approval__heading">Pull request: {detail.title}</h4>
			{detail.body !== "" && <p className="eda-approval__body">{detail.body}</p>}
			<p className="eda-hint">{plural(detail.files.length, "file", "files")} change:</p>
			<ol className="eda-approval__files">
				{detail.files.map((file) => (
					<li key={file.path} className="eda-approval__file">
						<p className="eda-approval__path">
							<code>{file.path}</code>{" "}
							<span className="eda-hint">({plural(file.lines, "line", "lines")})</span>
						</p>
						<pre
							className="eda-approval__content"
							tabIndex={0}
							aria-label={`Contents of ${file.path}`}
						>
							<code>{file.content}</code>
						</pre>
					</li>
				))}
			</ol>
		</div>
	);
};
