# AntigravityToCN - Google Antigravity 2.0 中文深度汉化工具

<div align="center">

**专为 Google Antigravity 2.0+ 客户端打造的深度中文本地化与一键事务化安装工具**

[快速上手](#-快速上手) • [核心特性](#-核心特性) • [系统架构](#-系统架构) • [命令行参考](#-命令行参考) • [开发与测试](#-开发与测试) • [常见问题](#-常见问题)

</div>

---

## 📖 项目简介

**AntigravityToCN** 是一款专为 Google Antigravity 2.0+ 设计的现代化中文汉化与客户端管理工具。不同于简单的文本替换或粗暴的覆盖补丁，本项目采用**声明式国际化系统**、**8 阶段原子事务管道**与**高性能 DOM 响应式运行时**，在实现全方位深度汉化的同时，提供极高的稳定性与安全性保障。

无论是前端界面、Shadow DOM、原生系统菜单、托盘图标、启动加载动画还是更新提示，均已实现深度本地化覆盖。

---

## ✨ 核心特性

- 🛡️ **8 阶段事务化安装与原子替换**
  安装过程具备完整的隔离工作区提取、AST/语法校验、预打包与同磁盘卷原子重命名轮转机制。任何环节发生异常均会自动触发无损回滚，确保客户端安全可用。
- 🚫 **绝对代码与终端禁区隔离**
  内置 25 层严格祖先链判定逻辑，对 Monaco 代码编辑区、Xterm 终端输出、调试控制台、代码块及用户输入/发送气泡保持绝对物理隔离，绝不影响代码编写与输出显示。
- 🔄 **智能纯净备份与官方升级无损同步**
  首次安装自动为官方原版 `app.asar` 创建带元数据的备份文件（`app.asar.bak` 及 `app.asar.bak.meta.json`）。当官方客户端升级新版本时，自动识别并安全轮转纯净备份，防止被污染。
- 🧩 **声明式词典与动态模板引擎**
  静态文案与动态句式完全分离。动态时间耗时（如 `Worked for 25s` → `运行耗时 25 秒`）、计划任务提示、额度刷新等文案均通过声明式正则模板捕获，不破坏标签与子节点结构。
- 🏷️ **品牌名展示三态定制**
  支持通过参数自定义左上角品牌名展示：保留官方英文（`Antigravity`）、隐藏品牌名或显示中文（`反重力智能编程`）。
- 💻 **跨平台与离线确定性**
  完美支持 Windows 与 macOS（支持 macOS 本地 ad-hoc 代码深度重签名）。依赖已严格锁定，安装与还原过程 100% 本地离线执行。
- 🔍 **环境审计与诊断模式**
  提供只读审计（`--audit`）与 JSON 报告导出功能，在不修改任何文件的提前下精确探测客户端版本、SHA-256 指纹、补丁锚点命中率与兼容性。

---

## 🚀 快速上手

### 方式一：一键脚本运行（推荐）

#### Windows 系统
1. 下载或克隆本项目。
2. 双击运行根目录下的 **`install.bat`**。
3. 按照提示选择品牌名展示方式，工具将自动探测安装路径、备份原版并注入汉化。
4. 如需恢复原版英文，双击运行 **`restore.bat`** 即可一键恢复。

#### macOS 系统
1. 双击运行 **`install.command`**（首次运行可能需要在终端赋予执行权限：`chmod +x install.command`）。
2. 如需恢复原版英文，双击运行 **`restore.command`**。

---

### 方式二：Node.js 命令行运行

确保本地已安装 Node.js（推荐 Node 18+）：

```bash
# 1. 首次运行安装项目依赖
npm ci --omit=dev

# 2. 一键安装汉化
npm run install:cn

# 3. 一键还原官方原版
npm run restore
```

---

## 🛠️ 命令行参考

`localization_engine.js` 提供了丰富的参数选项供高级用户与自动化集成使用：

```bash
node localization_engine.js [选项]
```

### 常用参数说明

| 参数 / 选项 | 默认值 | 详细功能说明 |
| :--- | :--- | :--- |
| *(无参数)* | - | 自动探测安装路径并执行事务化汉化安装 |
| `--huifu` | `false` | **官方原版还原**：从备份恢复原版 `app.asar` |
| `--audit` | `false` | **只读环境诊断**：分析客户端版本、哈希、补丁命中率，不修改任何文件 |
| `--dry-run` | `false` | 模拟演练诊断模式 |
| `--json-report[=path]` | `report.json` | 导出结构化诊断报告至指定 JSON 文件 |
| `--brand-title=<mode>` | `english` | 设置品牌名显示：`english`（英文）、`hidden`（隐藏）、`translated`（中文） |
| `--install-dir="<path>"` | *(自动探测)* | 手动指定 Antigravity 客户端安装目录或 `resources` 路径 |
| `--no-kill` | `false` | 安装时不主动关闭正在运行的 Antigravity 客户端进程 |
| `--inspect-backup` | `false` | 只读诊断现有备份文件的版本、SHA-256、元数据与汉化污染状态 |
| `--adopt-backup` | `false` | 自动诊断并纳管遗留的未记录元数据备份文件 |
| `--delete-backup` | `false` | 在执行还原时同步删除备份文件 |

### 命令行示例

```bash
# 执行只读诊断并导出审计报告
node localization_engine.js --audit --json-report=audit_report.json

# 手动指定安装目录并启用隐藏品牌名模式
node localization_engine.js --install-dir="D:\Programs\Antigravity" --brand-title=hidden

# 查看现有备份文件的诊断信息
node localization_engine.js --inspect-backup
```

---

## 📂 项目结构

```
AntigravityToCN/
├── dicts/                               # 声明式国际化词典系统
│   ├── manifest.json                    # 词典加载清单与配置
│   ├── allowlist.json                   # 模型与专有名词白名单
│   ├── templates.json                   # 动态文案正则匹配模板
│   └── exact/                           # 各功能页面精确词库
├── src/installer/                       # 核心安装器模块
│   ├── asar.js                          # ASAR 打包/解包/SHA-256 与签名
│   ├── backup.js                        # 纯净备份与生命周期管理
│   ├── dictionary.js                    # 词典加载与冲突检测
│   ├── discovery.js                     # 客户端安装路径智能探测
│   ├── patch_registry.js                # 原生补丁注册表（8大适配器）
│   ├── process.js                       # 目标进程管理与精准路径过滤
│   └── transaction.js                   # 8 阶段事务管道与回滚
├── scripts/                             # 构建与门禁脚本
│   ├── bootstrap_dependencies.js        # 依赖引导脚本
│   ├── build_release.js                 # 离线发行包构建脚本
│   └── release_gate.js                  # 发布质量门禁检查
├── tests/                               # 自动化测试用例集
├── localization_engine.js               # CLI 入口与 DOM 运行时生成器
├── install.bat / install.command        # 一键安装脚本
└── restore.bat / restore.command        # 一键还原脚本
```

---

## 🧪 开发与测试

本项目采用严格的工程化质量保障体系：

### 运行自动化测试

```bash
# 运行全部单测与集成测试
npm test
```

测试集涵盖：
- ASAR 打包与解包往返无损测试
- 声明式词典精确与标准化冲突检测
- DOM 运行时仿真测试（Shadow DOM、多节点拆分序列、微任务队列）
- 事务各阶段模拟故障与自动回滚保障
- 真实 2.8.1 代码切片指纹与补丁双向适配

### 运行发布质量门禁 (Release Gate)

```bash
npm run gate
```

门禁会严格校验：工作区状态、锁文件与离线依赖内置配置、词典冲突、补丁注册表版本规范、自动化测试通过率。

### 构建离线发行包

```bash
npm run release:pack
```

打包脚本会自动构建内置 `@electron/asar` 运行时依赖的离线分发包，并在 `release/` 目录下生成对应的 `SHA256SUMS.txt` 校验和文件供用户校验。

---

## ❓ 常见问题 (FAQ)

<details>
<summary><b>Q1: 汉化会影响代码编辑、终端输入或 AI 输出吗？</b></summary>
<b>不会。</b> 汉化引擎内部设有严格的禁区判定规则，对 Monaco 代码视图（<code>.view-lines</code>）、Xterm 终端（<code>.xterm</code>）、控制台输出容器以及用户发送的聊天气泡均设置了直接穿透保护，绝不修改用户代码和模型输出。
</details>

<details>
<summary><b>Q2: 官方发布新版本更新后，汉化会失效吗？</b></summary>
当 Antigravity 官方客户端更新后，原有修改会被官方安装包覆盖重置为英文。此时工具内置的备份更新保护会检测到官方原版更新，安全刷新纯净备份，您只需重新运行一次安装脚本即可再次完成汉化。
</details>

<details>
<summary><b>Q3: 安装过程中被杀毒软件拦截或意外断电怎么办？</b></summary>
本工具采用原子化重命名轮转与异常回滚机制，若过程中断，原版文件不会损坏；即使出现极端情况，只需运行 <code>restore.bat</code> 或使用 <code>node localization_engine.js --huifu</code> 即可瞬间恢复官方原版。
</details>

## 📄 许可证

本项目基于 [MIT License](LICENSE) 许可证开源，欢迎自由使用、修改与分享。

