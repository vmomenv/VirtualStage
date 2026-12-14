# VirtualStage · 环形沉浸式虚拟演播厅（Three.js 3D 会场）

依据参考图 `VirtualStage_ Futuristic Conference Auditorium.png` 重建的可交互 3D 会场页面。全部场景由代码实时渲染，不依赖任何在线 CDN，下载后即可离线运行。

![正视图预览](./preview-front.png)

## 快速开始

ES Module 需要通过 HTTP 加载，不能直接双击 `index.html`。在项目目录执行：

```bash
# 方式一
python3 -m http.server 8080

# 方式二
./serve.sh 8080
```

浏览器打开 <http://localhost:8080/>。

建议使用支持 WebGL 2 的 Chrome / Edge / Firefox / Safari，并开启硬件加速。

## 交互说明

| 操作 | 效果 |
| --- | --- |
| 拖拽画面 | 旋转视角，并自动切换到「自由视角」 |
| 滚轮 / 双指捏合 | 缩放 |
| 右键拖拽 / 双指拖动 | 平移 |
| 双击画面 | 回到当前视角的预设机位 |
| 顶部 `正视图 / 侧视图 / 俯视图 / 自由视角` | 平滑运镜切换机位（快捷键 `1` `2` `3` `4`） |
| 右侧色盘 `极光蓝 / 星云紫 / 冰海青` | 切换灯光氛围（快捷键 `L`） |
| `自动巡游` | 镜头在观众席上方缓慢环绕（快捷键 `A`，拖拽画面或按 `Esc` 退出） |
| `体积光束` | 开关 20 道聚光灯光束（快捷键 `B`） |
| `沉浸模式` | 隐藏全部界面，只保留 3D 画面（快捷键 `H`，`Esc` 退出） |

### URL 参数

可直接分享指定机位 / 氛围 / 纯净画面：

```text
/?view=front&mood=aurora
/?view=side&mood=glacier&ui=0
/?view=top
```

- `view`: `front` | `side` | `top` | `free`
- `mood`: `aurora` | `nebula` | `glacier`
- `ui`: `0` 隐藏界面（适合录制或截图）

## 场景还原内容

| 参考图元素 | 3D 实现 |
| --- | --- |
| 巨型曲面主屏 | 半径 12.6 m、宽约 14 m 的凹面 LED 墙。贴图先由独立 WebGL 管线渲染 3D 地球（昼夜贴图、云层、大气辉光、城市灯光），再在 2D Canvas 中叠加星空、标题与副标题合成 |
| 两侧无限符号灯箱 | 两块 3.95 × 5.93 m 侧屏，Canvas 实时绘制渐变、网格、星点、无限符号与排版；三套灯光氛围各有一张配色 |
| 三层环形舞台 | 外径 22.6 m 的三层圆形台体，嵌入发光灯带、金属收边、地面光环；台面使用自定义模糊反射着色器实时倒映主屏、人物与灯光 |
| 三位演讲者 | 全 3D 程序化人物：深蓝西装男士、象牙白西装女士、深色西装白鞋男士，带伸臂手势与呼吸 / 转头 / 摆手待机动画 |
| 讲台与导播摄像机 | 左侧斜面板讲台（带麦克风与发光饰条）、左右两台带三脚架 / 遮光斗 / 监视器 / 把手的讯道摄像机及摄像师 |
| 弧形观众席 | 三区扇形布局、420 个座椅（InstancedMesh），315 位观众由三种实例化网格与随机配色生成 |
| 顶部环形灯光桁架 | 半径 11.5 m 的四弦管桁架与斜撑，20 台摇头灯；每台灯带灯体、发光镜片、光晕精灵与自定义体积光锥着色器 |
| 环绕光束 | 20 道蓝 / 青 / 紫 / 白体积光束，带闪烁、条纹与渐隐；可一键开关 |
| 场馆建筑 | 背景墙、立柱灯带、侧墙肋条、金属翼板、吊顶与直线桁架、地面光池、漂浮微尘；俯视图自动切换为「剖面模式」，隐藏吊顶并改用哑光台面，保证平面可读性 |
| 页面视觉 | 毛玻璃顶栏、分段视角切换器、氛围色盘、状态标签、开场加载动画、响应式移动端布局 |

### 视角说明

- **正视图**：复刻参考图上方视角，正对主屏与三层舞台，前景保留观众剪影。
- **侧视图**：左前方 28° 机位，突出主屏曲面、侧屏纵深与舞台倒影。
- **俯视图**：从观众席后上方俯瞰，主屏、两侧灯箱、环形舞台、圆形桁架与弧形观众席同框；到达高空机位后自动隐藏吊顶与直线桁架。
- **自由视角**：右前方 3/4 英雄机位，可自由环绕、缩放、平移。

## 技术结构

```text
.
├── index.html                 页面结构与 UI 图标
├── css/style.css              玻璃拟态 UI、响应式布局与动效
├── js/
│   ├── config.js              机位、灯光氛围、舞台尺寸配置
│   ├── utils.js               随机数、缓动、Canvas 工具函数
│   ├── earth-screen.js        离屏 3D 地球渲染 + 主屏 / 侧屏 Canvas 贴图生成
│   ├── figures.js             演讲者、观众席（实例化）、摄像机、讲台
│   ├── venue.js               舞台、主屏、金属翼板、桁架、灯光、光束、反射台面
│   └── main.js                渲染器、后期合成、相机运镜、巡游、UI 绑定
├── assets/
│   ├── earth_*.jpg / *.png    地球昼夜、云层、高光贴图
│   └── fonts/                 Sora、Manrope 本地字体
├── vendor/
│   ├── three.module.js        Three.js r160
│   └── addons/                OrbitControls、EffectComposer、UnrealBloomPass、OutputPass、Reflector
├── serve.sh                   本地静态服务器
└── README.md
```

### 渲染管线

1. **Earth 主屏贴图**：启动时用一块 2048 × 1024 的离屏 WebGL 画布渲染地球（自定义昼夜 / 云层 / 大气着色器），再用 2D Canvas 叠加深空渐变、星点、标题 `VirtualStage` 与 `Connect · Present · Inspire`，最终合成一张 `CanvasTexture`。
2. **主渲染**：`EffectComposer`（4× MSAA HalfFloat 目标）→ `RenderPass` → `UnrealBloomPass` → `OutputPass`（ACES Filmic 色调映射，sRGB 输出）。
3. **台面反射**：`Reflector` + 自定义 `TopDeckReflectorShader`，对投影反射做多 taps 模糊、同心拉丝与暗色底漆混合，得到「抛光树脂」而非镜面的质感。
4. **体积光**：每道光束是一根单位圆锥，由自定义 GLSL 根据视角与法线夹角、沿程渐变和流动条纹计算叠加透明度，使用加色混合。
5. **后期与性能**：像素比上限 1.65（窄屏 1.35），反射贴图 1024（窄屏 768）；观众和桁架斜撑均使用 `InstancedMesh`；高空俯视时关闭反射 pass、隐藏吊顶，降低开销。

### 调参入口

- 机位坐标、FOV、三套灯光配色：`js/config.js`
- 主屏标题、地球光照、侧屏图案：`js/earth-screen.js`
- 人物数量 / 配色 / 姿势、座椅分区：`js/figures.js`
- 舞台尺寸、灯位、体积光目标、物理灯光强度：`js/venue.js`
- 泛光强度、曝光、灵敏度与巡游轨迹：`js/main.js`
- 界面主题色会跟随 `body[data-mood]` 的 CSS 变量自动切换：`css/style.css`

调试时可使用浏览器控制台中的 `window.__venue`：

```js
__venue.setView('top');
__venue.setMood('nebula');
__venue.toggleBeams();
__venue.bloom.strength = 0.55;
```

## 说明与限制

- 人物为程序化风格化建模，重点保证远景剪影、服装配色与手势辨识度，并非写实级角色资产。
- 应用面向桌面与移动端浏览器；在集成显卡或低端手机上如遇帧率偏低，可把 `js/main.js` 中 `getPixelRatio()` 的上限调低至 `1.0`，或在 `js/venue.js` 中关闭 `topDeck` 反射。
- 首次加载需要生成主屏贴图与编译着色器，在普通独显 / 核显设备上通常 1–2 秒内可进入场景。

## 素材与许可

- [Three.js](https://threejs.org/) r160 — MIT License
- 地球贴图来自 Three.js 官方示例 `examples/textures/planets`（NASA Visible Earth 衍生素材）
- 字体 Sora、Manrope — SIL Open Font License 1.1，本地打包自 Google Fonts
- 页面中的 UI 图标、无限符号、主屏画面与侧屏画面均由本项目代码实时绘制
