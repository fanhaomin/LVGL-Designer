/**
 * lv_conf.h —— 模拟器专用配置
 *
 * 只写需要偏离默认值的项。LVGL 9.5 的 lv_conf_internal.h 会给未定义的宏
 * 填默认值（widget 默认全开、lib 默认全关），所以这里保持极短——
 * 每多写一行，就多一处和上游默认值走岔的机会。
 *
 * 用 -DLV_CONF_INCLUDE_SIMPLE -I sim 让 LVGL 找到本文件。
 */
#ifndef LV_CONF_H
#define LV_CONF_H

/* ---- 显示 ----
 * 32 位（LVGL 内部即 XRGB8888，内存里 B,G,R,X）：RGB888 每通道 8 位。
 *
 * 16 位 RGB565 是红蓝 5 位、绿 6 位 —— 抗锯齿靠的就是把前景色和背景色
 * 按 alpha 混出中间色，565 只能表达 32/64 级红蓝，混出来的中间调会被
 * 量化到相邻档，于是笔画边缘出现一档一档的台阶，看着就是"锯齿"。
 * 888 有 256 级，中间调足够密，边缘才是真的渐隐。
 *
 * 代价只是内存翻倍（960×600 从 1.1MB 到 2.2MB，PC 上无所谓）。
 * 真机若确认是 565 屏，把这里改回 16 即可 —— main.c 两种都支持。
 */
#define LV_COLOR_DEPTH 32

/* ---- 内存 ----
 * 默认 64KB 不够：36 类控件 + 样式表 + 字体缓存跑一屏就爆。
 * 512KB 对 PC 模拟器毫无压力，换成真机时这里是最该按板子调的一项。
 */
#define LV_MEM_SIZE (512 * 1024U)

/* ---- 日志 ----
 * 关掉：模拟器是给设计器调用的，stdout 要留给渲染结果，不能混日志。
 */
#define LV_USE_LOG 0

/* ---- 字体 ----
 * 生成器只会用到这三个字号（ui_*.c 里的 lv_font_montserrat_NN）。
 * 只开用得到的，全开会让二进制膨胀好几 MB。
 */
#define LV_FONT_MONTSERRAT_14 1
/* 思源黑体简体：1338 个常用汉字。生成器对中文文案默认挂这个字体，
   否则真机上全是豆腐块——DOM 画布用系统字体，永远看不出这个问题。 */
#define LV_FONT_SOURCE_HAN_SANS_SC_14_CJK 1
#define LV_FONT_SOURCE_HAN_SANS_SC_16_CJK 1
#define LV_FONT_MONTSERRAT_16 1
#define LV_FONT_MONTSERRAT_20 1
#define LV_FONT_DEFAULT &lv_font_montserrat_14

/* ---- 控件相关的可选功能 ----
 * GIF 是 LVGL 内置解码器（不依赖外部库），默认却关着。
 * 生成器会为 lv_gif 输出 lv_gif_create()，不开这里就是链接错误。
 *
 * Lottie / 3D 纹理需要 ThorVG 与 GL 后端，这里保持关闭——
 * 生成器对它们输出的是 #if 保护 + 空容器占位，两种配置下都能编过。
 */
#define LV_USE_GIF 1

/* ---- 断言 ----
 * 全关：断言触发时 LVGL 会进死循环，模拟器卡死比报错更难查。
 * 真机调试时把 LV_USE_ASSERT_* 打开更有价值。
 */
#define LV_USE_ASSERT_NULL 0
#define LV_USE_ASSERT_MALLOC 0
#define LV_USE_ASSERT_STYLE 0
#define LV_USE_ASSERT_MEM_INTEGRITY 0
#define LV_USE_ASSERT_OBJ 0

#endif /* LV_CONF_H */
