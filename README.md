# CP (Cycle planning) (v0.1.9.3)

单文件、零后端、纯前端的骑行 + 射箭自适应训练规划系统，基于 Intervals.icu、佳明数据体系与智能骑行台工作流。

## 快速开始

```bash
# 1. 从唯一源码编译生成单文件网页
python3 src/build_cad_app.py

# 2. 运行全量自动化回归测试（Node.js 18+）
node tests/regression.mjs
```

编译完成后直接用浏览器打开 `dist/cad_planning.html` 即可使用，所有个人设置与 Intervals.icu 凭据仅保存在本地浏览器 `localStorage`。

## 目录结构

- `AGENTS.md`：给 Antigravity / AI Agent 的完整架构交接书与 5 条开发铁律
- `src/`：模块化唯一源码真相（`build_cad_app.py` 负责压缩课程库并按显式清单无损拼接 `styles/`、`templates/`、`js/`，所有改动均改此处后重新编译）
  - `src/build_cad_app.py`：构建脚本（240 行）
  - `src/styles/app.css`：主题变量与离线兜底 CSS
  - `src/templates/`：`shell_head.html`、`shell_nav.html`、`tab_*.html`、`shell_footer.html`
  - `src/js/`：`01_state_injury.js` ~ `16_init_selftest.js`（按执行顺序连续切分，零重排）
- `data/riduck_workout_catalog.json`：136 堂课程库数据源（133 Riduck + 3 户外课）
- `dist/cad_planning.html`：编译生成的单文件应用（v0.1.9.3，**严禁手改**）
- `tests/regression.mjs`：自动化回归测试（自检、30 组排课矩阵、射箭 A-TSS、云端续写、AI 边界护栏、补给计算引擎、数据分析 4 子 Tab / HRDC v2 / 双轨乳酸与 Mader 启发式模拟 / 糖原启发式教学模拟 / 伤痛三级拦截）
- `docs/`：历史架构白皮书、射箭模块设计说明、开源对标与审阅报告
