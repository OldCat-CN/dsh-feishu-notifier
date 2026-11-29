import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import z from "@deepseek-ai/schemastery";
//#region src/index.ts
const name = "dsh-feishu-notifier";
const inject = ["settings", "webServer"];
const Config = z.object({
	enabled: z.boolean().default(true).volatile(),
	webhook: z.string().role("secret").default("").volatile()
});
const TEST_PATH = "/api/feishu-notifier/test";
/**
* Ceiling on the Markdown text one card carries. A longer answer is not cut
* short: the notification continues in further cards of at most this size, so
* the whole answer arrives while each webhook call stays inside the payload
* budget.
*/
const MAX_PART_CHARS = 3e3;
/**
* Feishu's frequency limits for one custom-bot webhook: 5 messages/second to
* the same group and 100 messages/minute per bot. Consecutive cards are spaced
* below both: 300 ms is about 3.3 messages/second. A batch of at most
* {@link MESSAGES_PER_MINUTE_BUDGET} cards finishes well inside one minute and
* cannot exceed the minute budget, so only longer batches need the slower pace,
* which keeps them at about 90 messages/minute with headroom to spare.
*/
const PART_INTERVAL_MS = 300;
const MESSAGES_PER_MINUTE_BUDGET = 90;
const LONG_BATCH_INTERVAL_MS = 670;
/**
* Delay between two cards of a batch of `total` cards. Below the minute budget
* the base pace is enough; above it the batch spreads over more than a minute so
* no rolling minute exceeds the budget.
*/
function sendIntervalFor(total) {
	return total <= MESSAGES_PER_MINUTE_BUDGET ? PART_INTERVAL_MS : LONG_BATCH_INTERVAL_MS;
}
function delay(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
/**
* Tools whose invocation means the agent is blocked on a human decision, mapped
* to the line the card carries.
*/
const DECISION_TOOLS = /* @__PURE__ */ new Map([["ask_user_question", "智能体正在等待你回答问题。"], ["exit_plan_mode", "智能体正在等待你确认计划。"]]);
/**
* Card title — the push preview line, so it leads with the short "DSH" phrase
* and then names the session. Feishu's push preview shows only the card title,
* never the body, so the session name belongs here rather than in the body: a
* lock-screen notification then says which conversation needs attention.
*/
function titleFor(kind, sessionTitle = "", part) {
	const label = kind === "approval" ? "DSH 需要你的操作" : "DSH 对话已结束";
	const sequence = part === void 0 || part.total <= 1 ? label : `${label}（${part.index}/${part.total}）`;
	const session = sessionTitle.trim();
	return session === "" ? sequence : `${sequence} · ${session}`;
}
/** Card header colour, so an approval is visually distinct from a turn end. */
function templateFor(kind) {
	return kind === "approval" ? "orange" : "blue";
}
/**
* The session's display name — the title DSH shows in its session list.
*
* Read through `ctx.get` instead of a declared injection so a deployment that
* mounts no title service still loads this plugin and simply sends cards
* without the name. A title appears only after the service derives it from the
* conversation, so early notifications carry none; any read failure degrades to
* the unnamed card rather than dropping the notification itself.
*/
function sessionTitleOf(ctx, session) {
	if (typeof session !== "object" || session === null) return "";
	const titles = ctx.get("sessionTitle");
	if (titles === void 0) return "";
	try {
		const title = titles.get(session)?.title;
		return typeof title === "string" ? title.trim() : "";
	} catch {
		return "";
	}
}
/** Working directory of a session, used to resolve relative image paths. */
function sessionCwdOf(session) {
	const header = recordOf(session)?.header;
	const cwd = recordOf(header)?.cwd;
	return typeof cwd === "string" ? cwd : "";
}
/**
* Card body: the one-line reason, then the agent's final visible output (or
* its first card-sized part), so the push carries the answer itself instead of
* only the fact that the turn ended.
*/
function bodyFor(detail, output) {
	return output === "" ? detail : `${detail}\n\n${output}`;
}
const FENCE_LINE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
/**
* The fenced code block still open at the end of this text, when one is. It
* lets a card boundary fall inside code without breaking its rendering: the
* card that ends in the block closes it, and the next card reopens it.
*/
function fenceAfter(text) {
	let open;
	for (const line of text.split("\n")) {
		const match = FENCE_LINE.exec(line);
		if (match === null) continue;
		const run = match[1];
		if (open === void 0) {
			open = {
				line,
				marker: run
			};
			continue;
		}
		if (run[0] === open.marker[0] && run.length >= open.marker.length && match[2].trim() === "") open = void 0;
	}
	return open;
}
/** Cut boundary for a line longer than the ceiling, never inside a surrogate pair. */
function safeCut(text, max) {
	const code = text.charCodeAt(max - 1);
	return code >= 55296 && code <= 56319 ? max - 1 : max;
}
/**
* Feishu card images must reference an `image_key` returned by the image
* upload API. A custom-bot webhook has no upload capability, and an image
* pointing at a local path or an ordinary URL makes Feishu reject the whole
* card (`200570: card contains invalid image keys`) — the notification is
* lost, not just the picture. Those images are therefore rewritten as plain
* text that keeps the alt text, so the card still arrives.
*/
const IMAGE_KEY = /^img_[A-Za-z0-9._-]+$/;
const IMAGE_INLINE = /!\[([^\]]*)\]\(([^)]*)\)/g;
const IMAGE_REFERENCE = /!\[([^\]]*)\]\[([^\]]*)\]/g;
const INLINE_CODE = /(`+[^`]*`+)/g;
const URL_LIKE = /^(?:https?|data|file):/i;
/** Plain-text stand-in for one image that cannot be delivered. */
function imageLabel(alt) {
	const text = alt.trim();
	return text === "" ? "[图片]" : `[图片：${text}]`;
}
/**
* The local address of one image. A relative path is resolved against the
* session's working directory, so the link names a real location; URLs and
* absolute paths are kept as written.
*/
function imageAddress(target, baseDir) {
	if (baseDir !== "" && !isAbsolute(target) && !URL_LIKE.test(target)) return resolve(baseDir, target);
	return target;
}
/**
* One clickable link for an image. A local path becomes the `file:` URL a
* browser opens directly, so the notification can point at the picture without
* uploading anything; an ordinary URL is linked as it is, and a `data:` URI is
* only labelled because linking it would bloat the card.
*/
function imageLink(target, baseDir) {
	if (/^https?:/i.test(target) || /^file:/i.test(target)) return target;
	if (/^data:/i.test(target)) return void 0;
	const address = imageAddress(target, baseDir);
	try {
		return pathToFileURL(address).href;
	} catch {
		return;
	}
}
/**
* Degrade the image syntax on one line, leaving inline code spans untouched.
* The image becomes a link (or its plain address when no link can be formed).
*/
function degradeInlineImages(line, baseDir) {
	return line.split(INLINE_CODE).map((part) => {
		if (part.startsWith("`")) return part;
		return part.replace(IMAGE_INLINE, (match, alt, raw) => {
			const target = raw.trim().replace(/^<|>$/g, "").replace(/\s+"[^"]*"$/, "");
			if (IMAGE_KEY.test(target)) return match;
			const label = imageLabel(alt);
			const link = imageLink(target, baseDir);
			if (link !== void 0) return `${label}(${link})`;
			if (/^data:/i.test(target)) return label;
			const address = imageAddress(target, baseDir);
			return address === "" ? label : `${label}（\`${address}\`）`;
		}).replace(IMAGE_REFERENCE, (_match, alt) => imageLabel(alt));
	}).join("");
}
/**
* Rewrite Markdown images that Feishu would reject: local paths become `file:`
* links a browser opens directly, remote URLs become ordinary links, and
* fenced/inline code keeps its content verbatim.
*/
function degradeImages(text, baseDir = "") {
	if (!text.includes("![")) return text;
	let fence;
	const lines = [];
	for (const line of text.split("\n")) {
		if (fence !== void 0) {
			lines.push(line);
			const close = FENCE_LINE.exec(line);
			if (close !== null && close[1][0] === fence[0] && close[1].length >= fence.length && close[2].trim() === "") fence = void 0;
			continue;
		}
		lines.push(degradeInlineImages(line, baseDir));
		const open = FENCE_LINE.exec(line);
		if (open !== null) fence = open[1];
	}
	return lines.join("\n");
}
/**
* Split the visible output into card-sized parts.
*
* Cuts prefer line boundaries and cut a line only when it alone exceeds the
* ceiling. A cut that lands inside a fenced code block closes the fence on the
* card that ends there and reopens it on the next card, so code keeps rendering
* as code instead of leaking into prose. Parts are consecutive: sending them in
* order reproduces the answer across the chat.
*/
function splitOutput(text, max = MAX_PART_CHARS) {
	if (text.length <= max) return [text];
	const chunks = [];
	let rest = text;
	while (rest.length > max) {
		const lineBreak = rest.lastIndexOf("\n", max);
		if (lineBreak > 0) {
			chunks.push(rest.slice(0, lineBreak));
			rest = rest.slice(lineBreak + 1);
			continue;
		}
		const cut = safeCut(rest, max);
		chunks.push(rest.slice(0, cut));
		rest = rest.slice(cut);
	}
	if (rest !== "") chunks.push(rest);
	const parts = [];
	let fence;
	for (const chunk of chunks) {
		const body = fence === void 0 ? chunk : `${fence.line}\n${chunk}`;
		const open = fenceAfter(body);
		if (open === void 0) {
			parts.push(body);
			fence = void 0;
		} else {
			parts.push(`${body}\n${open.marker}`);
			fence = open;
		}
	}
	return parts;
}
/**
* One interactive-card payload. A custom bot renders Markdown through the
* card's own `markdown` element (Card JSON 2.0), so the final output keeps its
* headings, lists, code fences, and links instead of arriving as flat text.
*
* The header carries exactly one title line (the session name is part of it),
* so the card never reads as two competing headings, and the body keeps
* carrying only what happened and what the agent said.
*/
function cardPayload(title, template, body) {
	return {
		msg_type: "interactive",
		card: {
			schema: "2.0",
			config: { update_multi: true },
			header: {
				template,
				title: {
					tag: "plain_text",
					content: title
				}
			},
			body: {
				direction: "vertical",
				elements: [{
					tag: "markdown",
					content: body.trim() === "" ? title : body,
					text_align: "left"
				}]
			}
		}
	};
}
/**
* The card for one notification: kind picks the title and colour, output the
* body text, and sessionTitle names the session in the title. This builds a
* single card; `notify` paginates longer output through `splitOutput`.
*/
function notificationCard(kind, detail, output, sessionTitle = "", baseDir = "") {
	return cardPayload(titleFor(kind, sessionTitle), templateFor(kind), bodyFor(detail, degradeImages(output, baseDir)));
}
function recordOf(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
/**
* Visible text of an assistant message: its `text` blocks joined in order.
* Reasoning and tool-call blocks are dropped — the notification carries what the
* human would read in the conversation, not the model's working notes.
*/
function assistantText(message) {
	const content = recordOf(message)?.content;
	if (!Array.isArray(content)) return "";
	const parts = [];
	for (const block of content) {
		const part = recordOf(block);
		if (part?.type === "text" && typeof part.text === "string") parts.push(part.text);
	}
	return parts.join("\n").trim();
}
/** Readable text for the cancellation cause of an `aborted` turn end. */
function abortCauseText(cause) {
	const value = recordOf(cause);
	if (value === void 0) return "";
	switch (value.kind) {
		case "user": return "：用户取消";
		case "parent": return "：父代理取消";
		case "hook": return typeof value.reason === "string" ? `：${value.reason}` : "：钩子取消";
		case "disposed": return "：会话已释放";
		default: return "";
	}
}
/**
* Whether a `turn/end` reason deserves a notification.
*
* A user-initiated stop (`aborted` whose cancel cause is `user`) stays silent:
* whoever pressed stop is already sitting at the harness, so a Feishu push would
* only be noise. Cancellations the user did not request (parent, hook, disposed)
* still notify, since they can happen while nobody is watching the UI.
*/
function shouldNotifyTurnEnd(reason) {
	const value = recordOf(reason);
	if (value?.kind !== "aborted") return true;
	return recordOf(value.reason)?.kind !== "user";
}
/** Readable Chinese text for a `turn/end` reason. */
function turnReasonText(reason) {
	const value = recordOf(reason);
	if (value === void 0) return typeof reason === "string" ? reason : "结束原因未知";
	switch (value.kind) {
		case "completed": return "正常完成";
		case "blocked": return "被策略阻止";
		case "max-tokens": return "达到最大 token 限制";
		case "interrupted": return "从中断状态恢复时结束";
		case "forked": return "因分叉而结束";
		case "error": {
			const error = recordOf(value.error);
			return typeof error?.message === "string" ? `发生错误：${error.message}` : "发生错误";
		}
		case "aborted": return `已中止${abortCauseText(value.reason)}`;
		default: return "结束原因未知";
	}
}
function writeJson(res, status, value) {
	res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
	res.end(JSON.stringify(value));
}
/** Validate the saved webhook into the exact address the sender posts to. */
function webhookOf(value) {
	const webhook = value.trim();
	if (webhook === "") throw new Error("请先保存飞书机器人 Webhook 地址");
	if (new URL(webhook).protocol !== "https:") throw new Error("Webhook 必须使用 HTTPS 地址");
	return webhook;
}
async function postCard(webhook, payload) {
	const response = await fetch(webhook, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
		redirect: "error"
	});
	const body = await response.text();
	if (!response.ok) throw new Error(`Feishu webhook returned HTTP ${String(response.status)}: ${body.slice(0, 200)}`);
	try {
		const result = JSON.parse(body);
		if (result.code !== void 0 && result.code !== 0) throw new Error(`Feishu webhook rejected the message: ${result.msg ?? `code ${String(result.code)}`}`);
	} catch (error) {
		if (error instanceof SyntaxError) return;
		throw error;
	}
}
async function handleTest(req, res, config) {
	if (req.method !== "POST") {
		res.writeHead(405, { allow: "POST" });
		res.end();
		return;
	}
	if (!config.enabled.get()) {
		writeJson(res, 409, {
			ok: false,
			message: "飞书通知当前已关闭"
		});
		return;
	}
	try {
		await postCard(webhookOf(config.webhook.get()), cardPayload("DSH 飞书通知测试", "turquoise", "这是一条来自 DSH 的飞书通知测试消息。"));
		writeJson(res, 200, {
			ok: true,
			message: "测试消息已发送"
		});
	} catch (error) {
		writeJson(res, 502, {
			ok: false,
			message: error instanceof Error ? error.message : String(error)
		});
	}
}
/**
* Send one notification, reading the live configuration as it fires. Output
* longer than one card is paginated: the cards go out one after another, in
* order and paced by `sendIntervalFor`, so the answer arrives complete across
* several messages without reaching Feishu's frequency limits.
*/
function notify(config, kind, detail, output = "", sessionTitle = "", baseDir = "") {
	if (!config.enabled.get()) return;
	const webhook = config.webhook.get().trim();
	if (webhook === "") return;
	const parts = splitOutput(degradeImages(output.trim(), baseDir));
	const total = parts.length;
	const interval = sendIntervalFor(total);
	const send = async () => {
		for (const [index, part] of parts.entries()) {
			const body = index === 0 ? bodyFor(detail, part) : part;
			const title = titleFor(kind, sessionTitle, total > 1 ? {
				index: index + 1,
				total
			} : void 0);
			try {
				await postCard(webhook, cardPayload(title, templateFor(kind), body));
			} catch (error) {
				throw new Error(`第 ${String(index + 1)}/${String(total)} 条通知发送失败：${String(error)}`);
			}
			if (index < total - 1) await delay(interval);
		}
	};
	send().catch((error) => {
		console.warn(`[feishu-notifier] notification failed: ${String(error)}`);
	});
}
function apply(ctx, config) {
	ctx.effect(() => ctx.settings.configure({ auto: false }, ctx.fiber), "feishu-notifier: settings page policy");
	const finalOutput = /* @__PURE__ */ new Map();
	ctx.on("approval/request", (request, next) => {
		notify(config, "approval", request.reason ?? `工具 ${request.toolName} 正在等待批准。`, "", sessionTitleOf(ctx, request.agent?.session), sessionCwdOf(request.agent?.session));
		return next();
	});
	ctx.on("session/event", (session, event) => {
		if (event.type === "assistant/message") {
			if (session.header.origin === "subagent") return;
			const text = assistantText(event.data.message);
			if (text !== "") finalOutput.set(session.header.id, text);
			return;
		}
		if (event.type === "turn/end") {
			const output = finalOutput.get(session.header.id) ?? "";
			finalOutput.delete(session.header.id);
			if (session.header.origin === "subagent") return;
			if (!shouldNotifyTurnEnd(event.data.reason)) return;
			notify(config, "turn-end", `第 ${String(event.data.turn)} 轮：${turnReasonText(event.data.reason)}`, output, sessionTitleOf(ctx, session), sessionCwdOf(session));
		}
		const eventType = event.type;
		if (eventType === "tool/call" || eventType === "tool/ptc-dispatch-start") {
			const toolName = recordOf(event.data)?.name;
			const detail = typeof toolName === "string" ? DECISION_TOOLS.get(toolName) : void 0;
			if (detail !== void 0) notify(config, "approval", detail, "", sessionTitleOf(ctx, session), sessionCwdOf(session));
		}
	});
	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: TEST_PATH,
		handler: (req, res) => handleTest(req, res, config)
	}), "feishu-notifier: test route");
}
//#endregion
export { Config, apply, assistantText, degradeImages, inject, name, notificationCard, sendIntervalFor, shouldNotifyTurnEnd, splitOutput, turnReasonText };
