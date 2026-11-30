# 归档文档

这里放的是 v5 开发过程中写过、但**已经没有人引用**的材料。保留是为了留痕，不要拿它当现状：

- `survey-build.md` —— 构建链调研（build.sh 各阶段的早期笔记）。
- `survey-cmd.md` —— 命令层调研（57 条命令的早期清点，含后来删掉的写法）。
- `survey-webui.md` —— WebUI 调研（页面/组件清单）。
- `spec-cmds.md` —— 命令规格草稿（正式的契约看 `core/src/registry.rs` 和 `tools/gen.mjs`，说明看 `docs/v5/HANDOFF.md` §4）。

判断依据：仓库内（代码、脚本、其它文档）除自身外没有任何引用；内容已被 `docs/v5/ARCH.md`、`docs/v5/HANDOFF.md` 覆盖。

注意 `survey-native.md` **没有**归档：`docs/v5/RELAY-PLAN.md` 与 `docs/v5/spec-native.md` 还在引用它。
