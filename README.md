# LVGL 9.5 Web Designer

在浏览器里跑的 LVGL 界面设计器。**核心约束：画布上的每一个控件都必须能变成真实的 LVGL 9.5 对象**，而不是一张图。

双击 `index.html` 即可运行，无构建、无依赖、可离线。
顶栏「示例」能直接载入一张 960×600 的智能家居面板，看完整的项目长什么样；
「真机」会用真正的 LVGL 渲染同一份文档（需要本机 gcc，见第七节）。

---

## 一、它凭什么保证"所见即真机"

传统做法是：画布一套渲染逻辑，导出再写一套翻译逻辑，两边靠人工对齐。
这个项目把中间那层抽了出来。

```
        设计操作
           │
           ▼
      IR（文档模型）          js/ir.js
           │
           ▼
   调用序列 ops ────────────  js/commands.js   ← 唯一的"事实"
      │            │
      │            └──────────────► C 代码     js/codegen.js  （构建期：逐条打印）
      │
      └───────────────────────────► 画布       js/preview.js  （运行期：逐条执行）
```

`commands.js` 输出的不是"设计数据"，而是**这份设计在 LVGL 里到底执行了哪些调用**：

```
ui_card_1 = lv_obj_create(ui_scr_main)
lv_obj_add_style(ui_card_1, &ui_style_card, 0)
lv_obj_set_pos(ui_card_1, 24, 24)
lv_obj_set_size(ui_card_1, 208, 128)
```

画布和 C 生成器消费的是**同一份**指令。它们不是在"翻译设计"，而是在实现 `lv_xxx()` 的语义。所以两者不存在偏离，只存在"某个 API 的视觉语义实现得准不准"。

## 二、路线图覆盖情况

| 阶段 | 内容 | 状态 |
|---|---|---|
| V1.0 | 画布、拖拽、控件库、属性编辑 | 完成 |
| V1.1 | 多页面、图层管理、保存和加载 | 完成 |
| V1.2 | 图片、字体、**共享样式**、资源 | 部分（资源模型与 `lv_image_dsc_t` 生成已做，导入器未做） |
| V1.3 | LVGL 9.5 C 代码生成 | 完成 |
| V1.4 | 事件绑定、交互配置 | 部分（事件完成，动画未做） |
| V2.0 | 毛玻璃、复杂特效、实时预览 | 未做 |

注意 V1.3 被**提前到 V1.0 就打通**了。这是刻意的：只有"拖一个控件 → 导出 → 编译进模拟器 → 看到同样的东西"这条链路当天跑通，后面每个阶段才是在被验证过的模型上做加法。

### 控件库：36 个，覆盖 LVGL 9.5 全部常用控件

| 分类 | 控件 |
|---|---|
| 基础 | `lv_obj` `lv_button` `lv_label` `lv_image` `lv_imagebutton` `lv_line` `lv_led` |
| 数值与输入 | `lv_checkbox` `lv_switch` `lv_arc` `lv_arclabel` `lv_bar` `lv_slider` `lv_spinbox` `lv_spinner` `lv_dropdown` `lv_roller` `lv_textarea` `lv_keyboard` `lv_scale` |
| 复杂控件 | `lv_chart` `lv_table` `lv_calendar` `lv_buttonmatrix` `lv_list` `lv_msgbox` `lv_spangroup` |
| 容器 | `lv_menu` `lv_tabview` `lv_tileview` `lv_win` |
| 媒体 | `lv_gif` `lv_animimg` `lv_canvas` `lv_lottie` `lv_3dtexture` |

每个控件都按 9.5 头文件里的真实签名生成，几个容易踩的坑记在 `manifest.js` 顶部：`lv_buttonmatrix_create`（不是 `lv_btnmatrix`）、`lv_imagebutton_create`（不是 `lv_imgbtn`）、`lv_animimg_create`（在 `lv_animimage.h`）、`lv_chart_set_axis_range`（没有 `lv_chart_set_range`）、`lv_roller_set_options` 是三个参数。

**谁能装子控件**是一份白名单：`lv_obj` `lv_list` `lv_msgbox` `lv_menu` `lv_tabview` `lv_tileview` `lv_win`。`lv_button` 虽然是 `lv_obj` 派生、技术上能挂子对象，但设计器把按钮当叶子——它的文字由 `text` 属性托管。早期把它标成容器时，连续添加控件会全部塞进前一个按钮里，画布上看起来像"加不进去"。`tools/check.js` 把这份名单锁住了。

`lv_lottie` 和 `lv_3dtexture` 依赖外部后端（ThorVG、GL），生成的代码里是带着处理方法的 `TODO` 注释，不是假装能跑。

## 三、目录

| 文件 | 职责 |
|---|---|
| `js/props.gen.js` | **属性数据库（自动生成）**：LVGL 9.5 的 132 个真实 Style 属性，含名字/类型/分类/枚举 |
| `js/manifest.js` | 控件词表 + 控件专属字段（text/value/min/max/checked/src） |
| `js/ir.js` | 文档模型：页面、节点、共享样式、撤销栈、v1 文档迁移 |
| `js/commands.js` | **枢纽**：IR → 调用序列。共享样式的展开表也在这里 |
| `js/preview.js` | 调用序列 → DOM（运行期消费者） |
| `js/codegen.js` | 调用序列 → `.c` / `.h`（构建期消费者） |
| `js/app.js` | 编辑器外壳：控件库、页面、图层、样式库、属性、事件、快捷键、文件 |
| `css/app.css` | **编辑器自己的设计语言**：顶栏、面板、输入框、代码抽屉。全部走 CSS 变量 |
| `css/preview.css` | **画布上的控件渲染**（`.el`），模拟 LVGL 9.5 绘制。色值写死，不跟主题变 |
| `tools/gen-props.js` | 属性数据库生成器：`lvgl-style-props.txt` → `props.gen.js` + C 桩声明 |
| `tools/check.js` | 无浏览器自检：IR → ops → 全部 C 产物 |
| `tools/cbuild.js` | **把生成的 C 代码真的编译一遍**（gcc + 桩头文件） |
| `tools/lvgl_stub/lvgl.h` | 按 LVGL 9.5 真实签名写的桩头文件，仅供编译验证 |
| `tools/drive.js` | CDP 驱动的真实交互回归（多页面/样式/事件/资源） |
| `tools/props-test.js` | 属性检查器回归：搜索、设置、清除、落到代码 |
| `tools/drag-test.js` | 图层拖拽排序回归：重排、改父级、拒绝成环、撤销 |
| `tools/zoom-test.js` | 画布缩放回归：档位、滚轮焦点、适应窗口、放大后拖拽是否还准 |
| `tools/shot-widgets.js` | 36 个控件逐个点进画布并 2 倍截图，产物在 `shots/` |
| `tools/shot-ui.js` | 整界面截图（可指定分辨率、可带代码抽屉），改版前后对比用 |
| `tools/shot-drag.js` | 拖拽进行到一半的落点提示截图（插入线 / 放进去） |
| `demos/smart-home.js` | **示例工程**：960×600 智能家居面板，点顶栏「示例」载入 |
| `tools/make-dashboard.js` | 示例工程的生成器（布局用栅格常量写，不堆魔法数字） |
| `sim/pipeline.js` | **文档 → 真 LVGL 像素**：生成 C → 造字体 → gcc → 跑出 BMP |
| `sim/server.js` | 本机服务：静态托管 + `POST /api/sim`（编辑器的「真机」按钮走这里） |
| `sim/font.js` | 按文档实际用到的字符调 `lv_font_conv` 生成 `ui_font_cjkNN` |
| `sim/build.js` | 并发编译 LVGL 源码成 `liblvgl.a`（增量，改过 `lv_conf.h` 才全量） |
| `sim/main.c` | 运行器：单帧模式出 BMP；`--live` 常驻，flush 脏矩形直接写 stdout |
| `tools/shot-demo.js` | 载入示例并截「整窗 / 画布 / 真机浮层」三张图 |
| `tools/bmpcrop.js` | 裁剪 / 放大模拟器出的 BMP（零依赖，自带 PNG 编码） |
| `tools/live-test.js` | 真机运行的验收：画布有内容、指针事件到位、按下/抬起像素来去 |
| `tools/live-probe.js` | 直接和 `sim.exe --live` 对话（绕过浏览器定位问题） |
| `tools/live-diff.js` | 按像素比对"按下 → 抬起是否回到原样" |

### 界面：两套设计语言

编辑器和画布用的是**两套互不干扰的**样式。这不是洁癖，是正确性问题：

| 文件 | 管什么 | 跟主题变吗 |
|---|---|---|
| `css/app.css` | 编辑器本身（顶栏、面板、输入框、代码抽屉） | 变。全走 `--accent` / `--ink` 等变量 |
| `css/preview.css` | 画布上的控件（`.el`，模拟 LVGL 绘制） | **不变**。色值写死 |

早期两套是混在一个文件里的。后果是：想把编辑器的蓝调深一点，用户设计稿里所有蓝色控件
跟着一起变 —— 设计器最不该发生的事。

#### 规范要点

- **中性色偏冷**：`--ink` ~ `--ink-4` 四级，比纯灰干净，也不和画布里的暖色打架
- **强调色只有一个**：`--accent: #3b62f0`。工具类界面给第二个主色，注意力就散了
- **字级三档**：12px 面板标题 / 11.5px 行标签 / 10.5px 分区小标签（700 字重 + .07em 字距）
- **圆角三档**：6（输入框）/ 8（面板）/ 12（画布屏幕）
- **图标**：`index.html` 里一份 24×24 线性剪影 `<symbol>` 精灵，统一 1.7 线宽、圆头端点。
  36 个控件各配一个，全部靠 `<use href="#…">` 引用，不引外链 —— `file://` 直接打开也不掉图

原来每个控件配的是一个 Unicode 字符（`⬭ ▣ ◜ ▤`），字重、基线、可见范围全靠字体决定，
混在一起根本不是一套体系，换台机器还可能掉字形。这是必须换掉的。

#### 顺手修掉的三个真问题

- **代码抽屉一开，样式库被裁掉**。三个面板原来都是固定 `min-height`，可用高度只剩三分之一时
  最后一个面板直接被顶出视口。现在允许收缩（下限很小）+ 面板内自己滚。
- **图层行的样式徽标和类型不对齐**。两处 `margin-left:auto` 平分了空白，徽标位置随名字长度乱飘。
  现在类型占固定宽度靠右，徽标贴着它走。
- **画布外面那圈 8px 深色金属边框**。它原本是为了"让画布看起来像一块屏"，但设计稿一旦是
  满屏纯色，这圈黑边就会被当成设计本身的边框——用户会来问"我背景是蓝的，外面为什么是黑的"。
  规则很简单：**画布上不该出现用户没画过的像素**。现在屏幕边界只用 1px 发丝环 + 投影表达，
  设备外壳退化成纯定位容器（`padding:0`，无背景无边框）。

## 四、生成的产物

一次导出得到六个文件，边界很清楚：

| 文件 | 谁拥有 | 说明 |
|---|---|---|
| `ui_<screen>.c` | 生成器 | 每页一个，纯生成、可覆盖 |
| `ui_theme.c` | 生成器 | 共享样式表，`lv_style_init` + `lv_style_set_*` |
| `ui_assets.c` | 生成器 | 图片资源，`lv_image_dsc_t` + RGB565 像素数组 |
| `ui.h` | 生成器 | 汇总声明 |
| `ui_events.c` | **你** | 事件回调空实现，只生成一次，重新生成界面不会覆盖 |
| （无文件） | **你** | `ui_init()` 入口：目前需要自己按 `lv_init → ui_theme_init → xxx_create → lv_screen_load` 拼 |

`ui_events.c` 是"生成器幂等"这条原则的落点：生成器只负责在 `ui.h` 里声明、在页面里 `lv_obj_add_event_cb` 绑定，函数体永远归你写。

## 五、属性系统：132 个属性从哪来

属性表不是手写的。`tools/gen-props.js` 读取 `tools/lvgl-style-props.txt` ——
这份文件是从 LVGL 9.5 的 `src/misc/lv_style_gen.h` 提取的全量
`lv_style_set_<name>(lv_style_t * style, <type> value)` 清单，
并用 `src/core/lv_obj_style_gen.h` 交叉比对过（两个文件的属性集必须一致）。

提取结果：**128 个 style 属性 + 4 个便捷函数 = 132 个**，按类型分布：

| 类型 | 数量 | 例子 |
|---|---|---|
| int32_t | 66 | `blur_radius`、`shadow_spread`、`pad_radial`、`transform_rotation` |
| lv_opa_t | 19 | `bg_opa`、`border_opa`、`shadow_opa` |
| 枚举 | 17 | `align`、`border_side`、`flex_flow`、`blur_quality`、`grid_cell_x_align` |
| lv_color_t | 13 | `bg_color`、`outline_color`、`text_outline_stroke_color` |
| 指针（需资源） | 10 | `bg_grad`、`bg_image_src`、`grid_column_dsc_array`、`transition` |
| bool | 6 | `clip_corner`、`blur_backdrop`、`bg_image_tiled` |
| const lv_font_t * | 1 | `text_font` |

### 一份数据，三个消费者

LVGL 里 `lv_style_set_x` 和 `lv_obj_set_style_x` 同名，这是可以这么做的根本原因：

```
props.gen.js  { name: 'blur_radius', kind: 'int' }
    │
    ├─→ 属性面板：渲染成数字输入框
    ├─→ 画布：applyGenericStyle → 独立的 backdrop 模糊层（见下）
    └─→ 代码：lv_obj_set_style_blur_radius(ui_card_1, 12, 0)
              lv_style_set_blur_radius(&ui_style_card, 12)
```

**画布上的模糊不能用 `filter: blur()`。** CSS 的 `filter` 作用在整个子树上，
给 card 加模糊，卡里的文字和滑块会一起糊掉——而 LVGL 的 `blur_radius` 只影响对象自身的背景，
子对象是之后绘制的，一点不受影响。正确做法是在对象里垫一个铺满的图层（`.el-blur`，
`z-index:-1` + `backdrop-filter`），父级加 `isolation:isolate` 让它待在
「父级背景之上、子内容之下」。子控件绘制在图层之上，保持清晰。

这是近似，边界要说清楚：母体不透明、或者是渐变/图片背景时结果正确；
母体半透明且 `blur_backdrop=0` 时，LVGL 只糊自己那层半透明填充、背后的东西仍然清楚，
而画布会连背后一起糊。CSS 没有「只糊自身填充、把背后原样透出来」的原语，
做到要复制背景单独 filter，失真比收益大，这里接受偏差。
`props-test.js` 钉住了真正重要的那条：**对象自身不能挂 blur filter，子控件必须保持清晰。**

因此 `commands.js` 里**没有任何一个属性是硬编码的**。它只做一件事：
按 `STYLE_ORDER` 遍历，节点上有值就发一条 `lv_obj_set_style_<name>`。

### 分类

面板按 12 个分类组织（你规划的是 10 个，这里多了「图形属性」和「控件专属」——
把 image/line/arc 的属性从「高级」里分出来更符合直觉）：

基础 / 布局 / 背景 / 边框 / 阴影 / 变换 / 字体 / 模糊特效 / 动画 / 图形 / 高级 / 控件专属

每组可折叠、显示「已设置/总数」、支持中英文搜索（搜「模糊」或 `blur` 都行）。
未设置的属性默认隐藏，勾选「显示全部 132 个属性」或搜索时才出现。
由共享样式提供的属性会标成 `来自样式 card`，不会和对象自身的值混淆。

### 三个不能糊弄的地方

**1. 模糊必须是三个独立属性。** `blur_radius`（半径）、`blur_backdrop`（是否模糊背景）、
`blur_quality`（质量）在 LVGL 里是三个独立的 style 属性，合成一个「模糊」输入框就是错的。
现在它们在面板上是三行，生成三条调用。

**2. `pad_all` 与 `pad_top` 的先后顺序。** `pad_all` 是便捷函数，一次设四个方向。
如果它排在 `pad_top` 之后，用户单独调的某一侧会被覆盖。所以生成器强制把
`pad_all / pad_hor / pad_ver / margin_all` 排在最前，画布和代码用同一个顺序。

**3. 指针类属性不给假输入框。** `bg_grad`、`grid_column_dsc_array`、`transition` 等 10 个
需要结构体或资源引用，面板上标成「需资源」并置灰，而不是给个文本框让人填个不存在的标识符——
那正是上一轮 `lv_image_set_src(obj, img_logo)` 编译失败的同类错误。

## 六、共享样式为什么单独做



LVGL 的 `lv_style_t` 是**共享**的——多个对象 `lv_obj_add_style()` 指向同一份。所以这里也分两层：

- **局部属性**：只属于这个控件，生成成 `lv_obj_set_style_*(obj, ...)`
- **共享样式**：样式库里命名的一份，生成成 `lv_style_t` + `lv_obj_add_style`

如果按 CSS 直觉给每个对象生成一堆独立 style，20 个控件的界面会生成 20 份 style 结构，中低端 MCU 的 RAM 直接吃紧。左侧「样式库」点进去编辑的是样式本身，改一处，所有引用它的控件同时变。

## 七、真机运行（模拟器）

画布是 DOM 近似：改样式快、能选中，但它终究不是 LVGL。真机预览走另一条路——
把当前文档交给本机进程，用**真正的 LVGL 9.5** 编译运行，回来的是一帧帧像素，
和烧进板子看到的是同一份。

```bash
node sim/build.js        # 首次：把 vendor/lvgl-9.5.0 编成 liblvgl.a（463 个文件，约 18 秒）
node sim/server.js       # 起服务，然后从 http://localhost:5178 打开编辑器
```

点顶栏「真机」，浮层里就是一个**活着的界面**：hover、按下、滚动、转场都在跑。
鼠标事件是真的送进 LVGL 的指针驱动，跟板上触摸屏走同一条代码路径。

### 为什么不是"点一下回一张图"

第一版就是那样的：每次点击重新跑一遍 `sim.exe`，回一张 BMP。问题是**看得见某一刻，
看不见过程**——hover 要指针停在上面的那几帧，按下态要跨帧才成立，转场要时间。
所以改成常驻进程：

```
浏览器 --POST doc--> 服务端 --gcc--> sim.exe --live
      <-- 脏矩形帧流（RGBA）--|      <-- stdin 文本事件（M/D/U x y）--
```

- **帧流**：LVGL 每次 `flush` 的脏矩形，9 字节头（`'F'` + x,y,w,h）+ RGBA 像素，直接写 stdout。
  没变化的帧不发——空闲时一个字节都不产生。
- **输入**：`M x y` / `D x y` / `U x y` 三行文本走 stdin。
- **不重编译**：编译和渲染拆成两件事。`pipeline.build()` 出可执行文件，
  实时会话按「文档 + 页面」复用它；改一次设计才重编（3~4 秒），之后开关浮层是秒开。

> 输入一开始走的是 UDP（进程自己 bind 一个端口，把端口写进流头）。本机回环上
> 发包不报错、进程就是收不到——Windows 防火墙对新进程的入站 UDP 默认拦截，
> 回环也不例外。为一根 localhost 上的输入通道去跟防火墙搏斗不值得，
> 父进程本来就有我的 stdin。

链路本身也能单独跑：

```bash
node sim/pipeline.js demos/smart-home.json out.bmp   # 单帧（离线出图、回归测试用）
node tools/live-probe.js 70 100                      # 直接和常驻进程对话，不经过浏览器
node tools/live-diff.js 70 100                       # 按像素验证"按下 → 抬起回到原样"
```

**为什么必须用"导出那一套"生成器**：模拟器一旦和导出物不一致，它给出的"真机效果"就是假的。
所以 `pipeline.js` 直接 require 编辑器的 `commands.js` / `codegen.js`，产物与导出的 `.c` 逐字相同。

它带来的第一个发现是中文豆腐块：LVGL 内置的 CJK 字体只带 1338 个部首，"测试"两个字就掉出来了。
现在 `sim/font.js` 会扫一遍文档里所有字符串，按实际用到的字符调 `lv_font_conv` 生成
`ui_font_cjk14/16/20`——项目里有多少字就打多少，不背整份字库。

> 早先 `ui.h` 里没有 `LV_FONT_DECLARE(ui_font_cjk16)`，导出的工程第一次编译就报
> `undeclared`。模拟器因为把字体 `.c` 一起丢给 gcc，反而遮住了这个洞。现在 `tools/check.js`
> 断言了这一条。

### 画面为什么会"糊"、会"锯齿"

同一句话说清：**糊是缩放插值，锯齿是没有足够的像素**。两者都发生在显示链路上，
渲染器本身没错。能改的有三层，全部改完了：

**1. 显示层：一个设备像素必须落在整数个物理像素上。**
设备画 960×600，浮层一度给了画布 1040px 宽，CSS 的 `max-width:100%` 把 960 拉成
1040 = 1.083 倍，浏览器只能插值补像素 → 糊。现在 `simFit()` 算
`CSS 宽 = 画布宽 / (dpr × 采样倍数)`：dpr 1.25 的屏上 960 设备像素正好铺 960 个
物理像素，`image-rendering: pixelated` 才有意义（小数倍下等于没写）。

**2. 色深层：`LV_COLOR_DEPTH` 从 16 改成 32。**
RGB565 的红蓝只有 5 位。抗锯齿干的事就是"前景色 × α + 背景色 × (1−α)"，
565 只能表达 32 级红蓝，混出来的中间调被量化到相邻档，笔画边缘一档一档往下掉。
888 有 256 级，过渡才是连续的。`sim/lv_conf.h` 里改一行即可，`main.c` 两种都支持。

**3. 字体层：`lv_font_conv --bpp` 从 4 改成 8。**
4bpp 每个覆盖像素只有 16 级灰度，同样把抗锯齿的过渡砍成 16 档。8bpp 给满 256 档，
代价只是字体 `.c` 大几倍。这个值进了字体缓存签名——不改签名就会复用旧字形，
"改了配置没反应"这个坑在 `build.js` 的 `LV_USE_GIF` 上踩过一次。

三层都对了，剩下的就是**分辨率本身**：屏幕只有 960×600 个像素，一个像素就是一个
方块。20px 的中文字，横竖笔画只占 1 个像素，任何渲染器都只能给这个格子定一个灰度
——没有"更细"的余地。这不是缺陷，是这块屏的物理能力。

想验证这三层是否真的生效，`tools/live-test.js` 有两条硬断言：

```
✓ 按设计原始尺寸渲染（画布 960×600）
✓ 颜色是 RGB888（100% 的像素不在 RGB565 网格上；若是 16 位这里会 >90%）
```

初版是 `94.8%` 的像素落在 565 网格上——数字一比就知道 16 位还在跑。
帧数、输入、状态机全对，画面照样可以是糊的、缺色的，这三条测不出来。

### `原始` / `高清` 两个模式

标题栏右边那个按钮不是"放大"，是**采样方式**：

- **原始**（默认）：LVGL 画 960×600，1 个设备像素对 1 个物理像素。这是烧到板子上
  的样子，也是默认值，不记忆上次选择。
- **高清**：让 LVGL 按 1920×1200 真画一遍（坐标、线宽、字号全部 ×2，见
  `sim/scale.js`），再由浏览器精确降到 960 物理像素。每 1 个显示像素由 4 个渲染
  像素平均出来，边缘就平了——**界面大小完全不变**，只有平滑度变。

注意 `image-rendering` 必须跟着换：超采样时要 `auto`（要那圈双线性平均），
写成 `pixelated` 会退化成最近邻抽点，1920 里直接丢掉一半，比原始模式还糟。

高清不是真机效果，是"想看清一个 1px 描边"时的放大镜。它要重新编译，第一次几秒。

真机请求不会假定"页面就是模拟器托管的"。它按优先级探测服务地址：
记住的地址 → 同源 → 一组常见本地端口（5178/5179/5180/5188/5189），服务端开了 CORS。

以前这里固定用相对路径 `api/sim`，只有从 `http://localhost:5178` 打开才成立。
从 `file://` 打开、或者从 IDE 的预览面板打开（那个服务器只读，POST 一律
`403 Forbidden`），按钮就废了——浮层上只剩一行 `渲染失败：Forbidden`，看不出是谁拒绝的。

### 画布与真机的一致性

编辑器画布（DOM 近似）的默认外观**抄自 LVGL 9.5 默认主题**（`lv_theme_default.c`，浅色模式），
逐项核对过：主色 `#2196F3`（palette BLUE）、屏幕 `#F5F5F5`、卡片白底 `#E0E0E0` 边 2px 圆角 12、
文字 `#212121`。所以"不配置就显示的默认样子"两边一致。

三条容易踩的坑（都实测过）：

1. **init 里的颜色默认必须同时出现在 fields 白名单里**。画布应用 `init` 的全部默认值，
   生成器只输出 `fields` 里列出的属性 —— init 多出来的颜色会造成"画布有、真机没有"。
2. **复合控件的外壳属性可能被内部部件盖住**：日历 = 铺满的 buttonmatrix（card 白底）、
   表格 cell 用主题的 `bg_color_white`（显式黑字）、菜单 section 是 card 白卡。给主对象
   设 bg_color/text_color 在真机上根本看不见 —— 画布也跳过，直接画可见效果。
3. **内部零件的文字色必须继承外壳**（消息框标题、页签、列表标题、窗口头），
   CSS 写死颜色会破坏真机的继承链。

改完任何控件外观，跑 `node tools/widget-diff.js`：同一份文档，画布和真机并排出图
（`shots/widget-diff.png`），直接看差异。`tools/css-probe.js <ctor>` 可以读单个控件
在画布上的计算样式，排查"CSS 写了没生效"。

已知近似（画布仍是 DOM 模拟）：弧形文字（arclabel）沿弧排字、scale 的斜排标签、
tileview 的 tile 排布、键盘按键内容、spinbox 的光标位 —— 形状/颜色一致，细节排布不同。
要 100% 像素级一致，走下一节"画布换成真 LVGL"。

### 示例里的毛玻璃是怎么做的

LVGL 9.5 有 `blur_radius` + `blur_backdrop`，能做真背景模糊。示例工程的参数：

| 元素 | 关键属性 |
|---|---|
| 卡片 / 胶囊 / 搜索框 | `bg_color #16211F`、`bg_opa 40%`、`blur_radius 28`、`blur_backdrop true`、白色 `border_opa 16%` |
| 背景柔光 | 4 个整屏矩形，`bg_grad_dir VER/HOR` + `bg_main_opa` / `bg_grad_opa` 一端到 0% |
| 背景"房间" | 墙、木地板板缝、窗光、家具色块，全部低对比半透明 |

三个必须知道的点：

**1. `blur_backdrop` 不只是个开关，它决定糊谁。**
`true` 是"先糊背后已经画好的内容，再画自己" —— 只有配合 `bg_opa < 100%` 才看得见，
因为透明的地方正是糊过的地方。`false` 是"画完自己再糊"，糊的是自己这层填充，
纯色糊完还是纯色，白花一次卷积的时间。

**2. blur 不会把颜色扩散到对象外面。**
这条试错过：本想用"大圆 + 自身模糊"做光晕，结果圆的边缘永远是一条硬弧线 ——
因为卷积只在对象自己的矩形区域内进行。所以背景柔光改用**整屏矩形 + 线性渐变到全透明**：
矩形四条边都在屏幕外，而渐变淡出的那一端本身就是 0%，接缝不存在。

**3. 玻璃必须背后有东西可糊。**
纯色渐变背后糊完毫无变化，玻璃就只剩一个半透明色块。参考图里整个面板浮在室内照片上，
所以能看出"地板线被糊开了"。我们没有图片导入器，就用图元搭了个"房间"：
墙、板缝、窗光、家具 —— 刻意低对比，但有**硬边界**。这些边界就是被糊的对象：
卡片外面的板缝是锐利的，卡片里面同样位置的板缝消失成一片。

`preview.js`（画布）用 `backdrop-filter` 近似同一件事。它不是逐像素等价，但"糊背后、
不糊子控件"这个语义是一致的 —— 子控件画在模糊层之上，所以文字永远是清晰的。

## 八、若要把画布本身也换成真 LVGL

`preview.js` 现在是"用 DOM 近似实现 LVGL 语义"。要让它变成 100% 真实，只改这一个文件：

1. 用 Emscripten 把 LVGL 9.5 编译成 WASM，驱动层换成内存 framebuffer；
2. 把 `render()` 里的分发改成调用 WASM 同名函数；
3. 每帧把 framebuffer `putImageData` 到 `<canvas>`。

`commands.js`、`codegen.js`、`app.js`、IR 结构、JSON 格式**一行都不用改**。这正是把它设计成"指令流"而不是"样式树"的原因。

## 九、当前限制

| 项 | 状态 |
|---|---|
| flex / grid 布局 | **属性层已通**（`flex_flow`/`grid_cell_*` 等 20 个属性可设、能生成代码）；**画布上的布局求解未做**，所以还不能靠拖拽在 flex 容器里排布 |
| 中文点阵字体 | **已通**：`sim/font.js` 按文档字符集生成 `ui_font_cjk14/16/20`。但字号仍限这三档——`cjk24/28` 要改 `sim/font.js` 的 `sizes` 并重新生成，编辑器里写别的字号会链接失败 |
| 真机预览 | **已通**，但需要本机有 gcc：`node sim/server.js` 后从 `http://localhost:5178` 打开。`file://` 打开时「真机」按钮只会给出提示 |
| 图片资源 | 资源模型与 `lv_image_dsc_t` 生成已完成；**导入器未做**（还不能把 PNG 转成 RGB565），当前输出为纯色占位图 |
| 动画 | 未做。`lv_anim_t` 的语义比样式复杂，需要单独设计 |
| 特效 | 未做，且不会用 CSS 假装——没有原生 API 的效果应当显式降级 |

## 十、自检

```bash
node tools/gen-props.js      # 重新生成属性数据库（改属性表后跑）
node tools/check.js --full   # IR → 调用序列 → 全部 C，纯逻辑
node tools/cbuild.js         # gcc 编译生成的 C 代码（桩头文件）
node tools/drive.js          # 无头浏览器真实交互回归
node tools/props-test.js     # 属性检查器回归：搜索/设置/清除/落代码
node tools/drag-test.js      # 图层拖拽回归：重排/改父级/拒绝成环/撤销
node tools/zoom-test.js      # 画布缩放回归：档位/滚轮焦点/适应窗口/放大后拖拽精度
node tools/shot-widgets.js   # 把 36 个控件逐个点进画布并截图（shots/*.png）
node tools/shot-demo.js      # 载入示例并截图：画布一张、整窗一张
node sim/pipeline.js demos/smart-home.json out.bmp   # 示例的真机渲染（约 4 秒）
node tools/live-test.js      # 实时运行验收（需要先 node sim/server.js）
node tools/shot-sim.js 1080 720 1.25   # 截真机浮层；第三个参数是设备像素比，用来复现"糊"
```

### 画布缩放

底栏「分辨率 · − 100% + ⤢」：25/50/75/100/125/150/200/300 八档，`Ctrl +` / `Ctrl -` / `Ctrl 0` 同效，
点百分比回到 100% 并居中，⤢ 是适应窗口。**滚轮直接在画布上缩放**，以指针为焦点——
鼠标在哪就从哪长。`Shift + 滚轮` 平移，触控板左右滑也是平移。
缩放**只是视图状态**，不进 `doc`、不进导出，设计尺寸永远是「480 × 320」。

实现用的是 CSS `zoom` 而不是 `transform: scale()`，差别在布局：`zoom` 让元素在文档流里真的占那么大，
舞台的居中和滚动都还成立；`transform` 不参与布局，放大后会溢到舞台外面而且滚不到。
代价是**坐标换算**：指针位移是屏幕像素，节点坐标是画布像素，中间差一个缩放比。
`pointermove` 里必须 `/ (zoom/100)`，否则 200% 下拖 1px 控件会跳 2px —— `zoom-test.js`
就是钉这条的：300% 下拖 40 屏幕像素，`x` 只能增加 13。

焦点缩放有两处不这么写就会踩：

1. **舞台不能用 `place-items: center` 居中。** 布局居中会把溢出的内容往两侧推，
   而 `scrollLeft` 最小只能到 0，推到左上角外面的部分永远滚不到；内容比视口小时
   它又被钉死在正中、`scroll` 恒为 0，滚轮就变成"从中心长大"，鼠标在右下角也没用。
   现在的做法是给 `.stage-inner` 撑一圈约一个视口大的留白（`--stage-pad`），
   内容永远小于可滚范围，**居中靠把 scroll 摆到中点**（`centerStage`），不靠布局。
2. **滚动补偿不能拿"内容原点 + padding"硬算。** 设备上方还有分页条、下方有尺寸标注，
   水平和垂直的偏移量根本不同，推算结果会差十几到几十像素。改成直接量设备的
   `getBoundingClientRect()`：缩放前记下锚点对应的画布坐标 `(u,v)`，缩放后看设备跑到哪了，
   把差值补进 `scrollLeft`。`zoom-test.js` 里 100% → 125%（内容没溢出）和
   300% → 200%（溢出了）两种情形都钉了 2px 以内。

副作用是留白让内容永远"可滚"，滚动条会常驻——它只是噪音，静置时内容居中，
滚动条却在暗示还有东西没看到，所以舞台的滚动条隐掉了（`scrollbar-width: none`）。


### 图层拖拽排序

图层的行序就是父节点 `children` 的顺序，也就是**绘制顺序**（后创建的画在上面）。
所以拖拽不需要引入任何 `z` 字段：改数组顺序 = 改真实层级，画布、生成的 C 代码、
导出的 JSON 三处同时变。

落点分三种，判定靠指针在目标行里的相对高度：

| 位置 | 判定 | 结果 |
|---|---|---|
| 行的上 30% | `before` | 插到该行前面（同一父级） |
| 行的下 30% | `after` | 插到该行后面（同一父级） |
| 中间 40%（目标能装子控件时） | `into` | 变成它的最后一个子节点 |

三条硬约束，缺一条就会丢节点：

1. **不能拖进自己的子树**——否则这个节点成了自己的祖先，整棵子树从界面上消失。
2. **换父级后坐标要夹回新容器内**。控件坐标是相对父级的绝对值，从屏幕拖进 208×128 的卡片
   时，`y=172` 会落在卡片外面，看起来就像"拖没了"。
3. **插入下标要在移除源节点之后再算**。同一个父级里往后移，取出元素后目标下标会前移一位，
   先算后移会差一格。

`drag-test.js` 用真实 `DragEvent` 派发走同一批监听器（CDP 的 `Input` 域模拟不了原生拖放），
并顺带断言「上移 / 下移」按钮的行方向和拖拽一致。

`shot-widgets.js` 是唯一能证明"控件真的画出来了"的一环。纯逻辑自检和 gcc 只能证明
**代码是对的**，证明不了画布上有东西——它按控件库顺序逐个点按钮、在属性面板写坐标、
再把设备屏幕区域按 2 倍裁出来，`shots/01-basic.png`、`02-input.png`、`03-composite.png`
就是它的输出。

`props-test.js` 覆盖的是一条完整回路，缺一不可：

```
搜索 blur        → 命中 blur_radius / blur_backdrop / blur_quality
设 blur_radius=12 → 画布 filter 立刻变成 blur(12px)
打开代码面板      → lv_obj_set_style_blur_radius(ui_card_1, 12, 0)
点清除           → 代码里这条调用消失
```

`cbuild.js` 是目前最硬的一条证据：它会把 36 种控件的产物全部丢给 gcc，
参数个数、参数类型、符号声明任何一处对不上，编译就过不去。
早期版本正是在这一步暴露出 `lv_image_set_src(obj, img_logo)` 的裸标识符问题——
真机上根本编译不了。
