# Vibe 里程碑总览

**唯一主流程**　需求分析 → 方案规划 → 计划评审 → 编码开发 → 分支评审 → 最终验证 → 交付。

记忆、TODO、恢复和复盘按需使用。保留独立评审、范围校验、人工授权及有效验收证据。轻量修复复用范围内有效证据，确认既定验收项失败才走对应标准返工。面板只供工程师查看和操作。

## 交付状态

| 系列                                                          | 进度          | 范围与后续                                                                                       |
| ------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------ |
| [Q · 通用代码评审](milestones/Q-code-review.md)               | Q1～Q3 已交付 | PLAY-109 已验证评审、关联修复、复审和验收恢复，Q4 暂不启动。                                     |
| [L · 宿主生命周期 Hooks](milestones/L-lifecycle-hooks.md)     | L1～L6 已评估 | 仅 Lead 接入，Codex 可选工具记录。Stop 默认观察，Codex 可选空答纠偏。L5 跳过。启用及移除已演练。 |
| [W · 原宿主继续执行](milestones/W-host-wakeup.md)             | 待验证        | 先验证 W1.1 原线程恢复，通过后再做 W1.2、W1.3。W2 独立验证，W3 只采纳已验证能力，W4 可独立交付。 |
| [B · Playground](milestones/B-agent-playground.md)            | B1～B5 已交付 | PLAY-105 已验证等待期间的决策与续跑，未证明会话结束后能自动恢复。                                |
| [R · 原宿主与人工决策](milestones/R-host-decisions.md)        | R1～R6 已交付 | 面板保存决定，宿主读取并执行。                                                                   |
| [D · 开发与评审展示](milestones/D-dashboard-review.md)        | D1～D4 已交付 | 历史提交沿用旧 R1～R4 编号。                                                                     |
| [A · 工作流与数据访问](milestones/A-workflow-optimization.md) | A1～A4 已交付 | 含回归检查入口。                                                                                 |
| [K · 项目知识](milestones/K-project-knowledge.md)             | K1～K6 已交付 | 经验审核、复用和规则写回。                                                                       |
| [M · 数据架构](milestones/M-data-architecture.md)             | M1～M2 已交付 | M3～M6 原迁移路线暂缓，任务保留本地 JSON，长期记忆使用 SQLite。                                  |
| [S · 研发能力](milestones/S-engineering-skills.md)            | S1～S5 已整合 | 交付见 A、K，S6 暂缓。                                                                           |
| [H · 托管 Lead](archive/H-host-management.md)                 | 已下线        | 仅保留历史方案与实验证据。                                                                       |

每个系列在一份文档内维护。验收数量对应交付当时的版本，后续修改按[研发规范](../AGENTS.md)选择检查。

**交付记录格式**　每个已完成项在对应复选框后补充 `提交号 | 检查及退出码 | 场景与实际结果 | 未验证范围或回滚说明`。失败或未覆盖的关键场景保留待办。仅记录脱敏结果，不把本地运行文件加入仓库。

## 参考与维护

- [项目维护 Skill](../.agents/skills/vibe-maintainer/SKILL.md) 提供源码排查路径和按影响范围选择验证的方法。
- [Cursor pstack](https://github.com/cursor/plugins/tree/main/pstack) 提供目标复述、验证方法生成、纠错和规范精简的参考。
- [Matt Pocock Skills](https://github.com/mattpocock/skills) 提供分轮澄清、规格、功能切片、行为测试、交接、复盘和架构诊断的参考。

按里程碑独立提交。完成时记录提交号、实际验证结果和未验证范围。本文档只跟踪研发工作，不存放用户任务原文、运行数据或私有证据。
