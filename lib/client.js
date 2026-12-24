window.__ModuleLoader__.load({
	id: "dsh-feishu-notifier",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let _deepseek_ai_dsh_client_ui_primitives_client = require("@deepseek-ai/dsh-client-ui-primitives/client");
		let react_jsx_runtime = require("react/jsx-runtime");
		//#region src/client/FeishuSettingsSection.tsx
		function messageOf(error) {
			return error instanceof Error ? error.message : String(error);
		}
		/**
		* Read one namespace's write-only secret slots out of the shared mirror. The
		* webhook never rides a settings response, so its configured state comes from
		* the redaction sidecar rather than from the section value.
		*/
		function secretConfigured(mirror, namespace, field) {
			return (mirror.view?.namespaces.find((entry) => entry.ns === namespace))?.secrets.some((secret) => secret.path.length === 1 && secret.path[0] === field && secret.set) ?? false;
		}
		function FeishuSettingsSection({ controller }) {
			const snapshot = (0, react.useSyncExternalStore)((0, react.useCallback)((listener) => controller.form.subscribe(listener), [controller]), (0, react.useCallback)(() => controller.form.getSnapshot(), [controller]));
			const mirror = (0, react.useSyncExternalStore)((0, react.useCallback)((listener) => controller.mirror.subscribe(listener), [controller]), (0, react.useCallback)(() => controller.mirror.getSnapshot(), [controller]));
			const [draft, setDraft] = (0, react.useState)("");
			const [busy, setBusy] = (0, react.useState)(false);
			const [status, setStatus] = (0, react.useState)("");
			(0, react.useEffect)(() => {
				controller.mirror.ensure();
			}, [controller]);
			const writable = snapshot.status === "ready" && snapshot.writable;
			const enabled = snapshot.value?.enabled ?? true;
			const webhookConfigured = secretConfigured(mirror, controller.namespace, "webhook");
			const disabled = !writable || busy;
			const saveEnabled = async (next) => {
				setBusy(true);
				setStatus("正在保存…");
				try {
					const accepted = await controller.form.set("enabled", next);
					setStatus(accepted ? next ? "通知已开启" : "通知已关闭" : "设置未保存，请重试");
				} catch (error) {
					setStatus(messageOf(error));
				} finally {
					setBusy(false);
				}
			};
			const saveWebhook = async () => {
				const value = draft.trim();
				if (value === "") {
					setStatus("请输入 Webhook 地址");
					return;
				}
				setBusy(true);
				setStatus("正在保存…");
				try {
					if (await controller.form.set("webhook", value)) {
						setDraft("");
						setStatus("Webhook 已保存到 DSH 设置文件");
					} else setStatus("Webhook 未被接受，请确认地址是可用的 HTTPS 链接");
				} catch (error) {
					setStatus(messageOf(error));
				} finally {
					setBusy(false);
				}
			};
			const sendTest = async () => {
				setBusy(true);
				setStatus("正在发送测试消息…");
				try {
					setStatus(await controller.test());
				} catch (error) {
					setStatus(messageOf(error));
				} finally {
					setBusy(false);
				}
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				style: {
					maxWidth: 680,
					display: "grid",
					gap: 24
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
					style: {
						margin: 0,
						fontSize: 24
					},
					children: "飞书通知"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					style: {
						color: "var(--dsw-alias-label-secondary)",
						lineHeight: 1.6
					},
					children: "当智能体等待你的批准、需要回答问题，或一轮对话结束时，向飞书机器人发送提醒。"
				})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					style: {
						display: "grid",
						gap: 16,
						padding: 20,
						border: "1px solid var(--dsw-alias-border-l1)",
						borderRadius: 16
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: {
								display: "flex",
								alignItems: "center",
								justifyContent: "space-between",
								gap: 16
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", {
								style: { display: "block" },
								children: "启用通知"
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("small", {
								style: { color: "var(--dsw-alias-label-secondary)" },
								children: "关闭后不会发送任何飞书消息。"
							})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.Switch, {
								checked: enabled,
								disabled,
								label: "启用通知",
								onChange: (next) => {
									saveEnabled(next);
								}
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
							style: {
								display: "grid",
								gap: 8
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: "Webhook 地址" }) }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									"aria-label": "Webhook 地址",
									type: "url",
									value: draft,
									placeholder: webhookConfigured ? "已配置地址；输入新地址以替换" : "请输入飞书机器人 Webhook",
									disabled,
									onChange: (event) => {
										setDraft(event.target.value);
										setStatus("");
									},
									style: {
										minHeight: 40,
										padding: "0 12px",
										borderRadius: 10,
										border: "1px solid var(--dsw-alias-border-l1)",
										background: "var(--dsw-alias-bg-layer-1)",
										color: "inherit"
									}
								}),
								webhookConfigured && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("small", {
									style: { color: "var(--dsw-alias-label-secondary)" },
									children: "已保存的 Webhook 不会回显；留空即保持现有地址。"
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: {
								display: "flex",
								flexWrap: "wrap",
								gap: 10
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.Button, {
								variant: "primary",
								size: "sm",
								disabled,
								onClick: () => {
									saveWebhook();
								},
								children: "保存 Webhook"
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.Button, {
								variant: "outline",
								size: "sm",
								disabled: disabled || !webhookConfigured,
								onClick: () => {
									sendTest();
								},
								children: "发送测试消息"
							})]
						}),
						!writable && snapshot.status !== "loading" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: {
								margin: 0,
								color: "var(--dsw-alias-label-secondary)"
							},
							children: "当前部署的设置为只读，无法在此修改。"
						}),
						status !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							role: "status",
							style: {
								margin: 0,
								color: "var(--dsw-alias-label-secondary)"
							},
							children: status
						})
					]
				})]
			});
		}
		//#endregion
		//#region src/client/index.ts
		/** Settings namespace of this plugin: the profile entry id its bundle patch inserts. */
		const SETTINGS_NAMESPACE = "feishu-notifier";
		const TEST_PATH = "/api/feishu-notifier/test";
		const inject = ["slots", "configForms"];
		function apply(ctx) {
			const controller = {
				namespace: SETTINGS_NAMESPACE,
				form: ctx.configForms.get(SETTINGS_NAMESPACE),
				mirror: ctx.configForms.describe(),
				test: async () => {
					const response = await fetch(TEST_PATH, { method: "POST" });
					const result = await response.json();
					if (!response.ok || result.ok !== true) throw new Error(result.message ?? `HTTP ${String(response.status)}`);
					return result.message ?? "测试消息已发送";
				}
			};
			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: SETTINGS_NAMESPACE,
				order: 25,
				label: () => "飞书通知",
				inject: () => ({ controller })
			}, FeishuSettingsSection));
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map