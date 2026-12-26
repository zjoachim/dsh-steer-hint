# dsh-steer-hint

给 DeepSeek Harness（DSH）的**官方「插话发送」/ Steer** 加一条模型侧引导提示。保留官方输入框、官方 Steer 按钮、原始消息气泡和会话日志里的用户原文；只额外插入一条聊天界面不显示的上下文，让模型明确“这是运行中插话，按当前任务增量/纠偏处理”。

## 问题

DSH 在收件箱层区分 `next-step`（Steer）与 `next-turn`（Queue），但官方 Steer 被认领并写成 `user/message` 时，`source` 仍是普通 `{ kind: "user" }`，消息正文也没有标记。模型只能从上下文时机猜，容易把“插话”当成新任务，停下手头工作、重开计划或重复已完成的部分。

## 做法

Host-only Cordis 插件，监听 `agent/pre-step` waterfall：

- 只处理**同一回合继续执行**的步骤（`payload.step > 1`）；
- 只处理本步刚认领、`role === "user"`、`source.kind === "user"` 的消息；
- 在每条这样的官方 Steer 消息**前面**插入一条隐藏 user-role 上下文，`source.kind = "dsh-steer-hint"`；
- 原始用户消息一个字节都不改，不注入浏览器代码，不修改 DSH 核心文件；
- 排队发送（`next-turn`）与新回合首步（`step === 1`）不加提示；
- 其它来源的上下文（goal、runtime-context、ptc、插件通知等）不碰。

隐藏消息在 Chat 中被归为 context，不显示成用户气泡（与 `dsh-prompt-spice` 等插件同一机制）；请求派生只按 role 组装，模型会收到它。隐藏消息会留在会话日志中，每次 Steer 增加约 300 token 的固定上下文。

默认提示正文（English only，不随界面语言变化）：

```text
<system-reminder>
[DSH | Official Steer interjection] The next user message is an official mid-turn Steer interjection sent while you are already working. It is not a new standalone task and not a queued next-turn message.
Treat it as an addition or course correction to the current task: preserve work that is already completed and accepted, finish the current atomic step first, then apply the interjection with the smallest relevant change. Do not restart the task, replan the whole turn, redo completed work, clear the original goal, or stop to write a long progress report.
If it conflicts with earlier instructions, the interjection takes precedence within its stated scope only. If it is only a question or a status nudge, answer or acknowledge it briefly in one or two sentences, then continue the original task. Stop, cancel, or replace the task only when the interjection explicitly asks you to.
</system-reminder>
```

## 安装

公开仓库：<https://github.com/zjoachim/dsh-steer-hint>。

从这个仓库安装到 web profile：

```sh
dsh plugin --profile web add github:zjoachim/dsh-steer-hint
```

本地开发时，把下面占位路径换成你克隆的 `dsh-steer-hint` 目录绝对路径：

```sh
dsh plugin --profile web add link:/absolute/path/to/dsh-steer-hint
```

然后重启 DSH。卸载：

```sh
dsh plugin --profile web remove dsh-steer-hint
```

也可以在 `cordis.patch.yml` 行里配置：

```yaml
config:
  enabled: true
  hint: "自定义提示正文"   # 省略则使用默认提示
```

## 验证

单元测试不依赖 DSH 宿主：

```sh
node --test
```

覆盖：首步/排队不注入、官方 Steer 注入隐藏提示且原文与引用不变、同一批多条 Steer 各有一条、其他 context 不碰、被上游克隆的同 id 消息仍可识别、自定义/关闭配置、waterfall 注册与 reject 原样返回。

手工集成验收（安装并重启后）：

1. 让一个任务连续跑工具，在运行中用官方「插话发送」发一句不带“继续”的增量要求；
2. 看聊天气泡仍只显示原插话；
3. 在会话日志里应看到原 `user/message` 前有一条 `source.kind === "dsh-steer-hint"` 的隐藏 `user/message`；
4. 分别在排队发送与新回合普通发送时确认没有该隐藏消息。

## 兼容性

- 编写时核对：DSH `0.3.0-rc.5` 的 `dsh-agent-loop`（`agent/pre-step` payload 含 `step`）、`dsh-session`/`dsh-session-store`（隐藏上下文来源不渲染为用户气泡）与 `dsh-client-ui-chat` 可见性过滤。
- 依赖宿主提供 `agent/pre-step` waterfall；若未来 DSH 改变 payload 或把 Steer 改到别的边界，需回归上述手工验收。
- 仅 Host 半区，无 npm 运行时依赖。包名 `dsh-steer-hint` 在 npm 尚未发布。
