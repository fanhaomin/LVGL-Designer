/**
 * lvgl.h —— 编译验证用的桩头文件
 *
 * 目的：在没有真实 LVGL 源码的环境下，用真实签名把生成的 C 代码编译一遍，
 *       从而验证「生成器发出的调用」在语法、参数个数、参数类型上是否成立。
 *
 * 注意：这里只声明被生成器用到的 API，签名按 LVGL 9.5 写。
 *       它不是 LVGL 的替代品，只是让 gcc 当一次裁判。
 *       一旦签名抄错，这个文件本身就失去意义，所以改它要对照真实头文件。
 */
#ifndef LVGL_STUB_H
#define LVGL_STUB_H

#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>

/* ---- 基本类型 ---- */
typedef struct _lv_obj_t lv_obj_t;
typedef struct _lv_event_t lv_event_t;
typedef struct _lv_font_t lv_font_t;

typedef struct { uint8_t blue; uint8_t green; uint8_t red; } lv_color_t;
typedef uint8_t  lv_opa_t;
typedef uint32_t lv_style_selector_t;
typedef uint16_t lv_state_t;
/* 9.x 起为浮点（LV_USE_FLOAT 时），默认 int32_t；仅作占位 */
typedef int32_t  lv_value_precise_t;

typedef struct { uint32_t dummy; } lv_style_t;

typedef void (*lv_event_cb_t)(lv_event_t * e);

/* ---- 枚举 / 常量 ---- */
typedef enum {
    LV_ANIM_OFF = 0,
    LV_ANIM_ON  = 1
} lv_anim_enable_t;

typedef enum {
    LV_EVENT_ALL        = 0,
    LV_EVENT_PRESSED    = 1,
    LV_EVENT_CLICKED    = 7,
    LV_EVENT_VALUE_CHANGED = 15
} lv_event_code_t;

#define LV_OPA_TRANSP 0
#define LV_OPA_20     51
#define LV_OPA_40     102
#define LV_OPA_50     127
#define LV_OPA_80     204
#define LV_OPA_COVER  255

#define LV_STATE_DEFAULT 0x0000
#define LV_STATE_CHECKED 0x0001

#define LV_PART_MAIN      0x000000
#define LV_PART_INDICATOR 0x010000
#define LV_PART_KNOB      0x030000

#define LV_RADIUS_CIRCLE 0x7FFF

#define LV_SIZE_CONTENT 0x7FFF

/* ---- 颜色 ---- */
lv_color_t lv_color_hex(uint32_t c);

/* ---- 对象 ---- */
lv_obj_t * lv_obj_create(lv_obj_t * parent);
void lv_obj_set_pos(lv_obj_t * obj, int32_t x, int32_t y);
void lv_obj_set_size(lv_obj_t * obj, int32_t w, int32_t h);
void lv_obj_center(lv_obj_t * obj);
void lv_obj_delete(lv_obj_t * obj);
void lv_obj_add_state(lv_obj_t * obj, lv_state_t state);
void lv_obj_remove_state(lv_obj_t * obj, lv_state_t state);
void lv_obj_add_style(lv_obj_t * obj, lv_style_t * style, lv_style_selector_t selector);
void lv_obj_add_event_cb(lv_obj_t * obj, lv_event_cb_t event_cb, lv_event_code_t filter, void * user_data);
void lv_style_init(lv_style_t * style);
void lv_screen_load(lv_obj_t * scr);

/* ---- 控件 ---- */
lv_obj_t * lv_label_create(lv_obj_t * parent);
void lv_label_set_text(lv_obj_t * obj, const char * text);

lv_obj_t * lv_button_create(lv_obj_t * parent);

lv_obj_t * lv_slider_create(lv_obj_t * parent);
void lv_slider_set_range(lv_obj_t * obj, int32_t min, int32_t max);
void lv_slider_set_value(lv_obj_t * obj, int32_t value, lv_anim_enable_t anim);

lv_obj_t * lv_bar_create(lv_obj_t * parent);
void lv_bar_set_range(lv_obj_t * obj, int32_t min, int32_t max);
void lv_bar_set_value(lv_obj_t * obj, int32_t value, lv_anim_enable_t anim);

lv_obj_t * lv_switch_create(lv_obj_t * parent);

lv_obj_t * lv_checkbox_create(lv_obj_t * parent);
void lv_checkbox_set_text(lv_obj_t * obj, const char * text);

lv_obj_t * lv_arc_create(lv_obj_t * parent);
void lv_arc_set_range(lv_obj_t * obj, int32_t min, int32_t max);
void lv_arc_set_value(lv_obj_t * obj, int32_t value);
void lv_arc_set_bg_angles(lv_obj_t * obj, lv_value_precise_t start, lv_value_precise_t end);

lv_obj_t * lv_image_create(lv_obj_t * parent);
void lv_image_set_src(lv_obj_t * obj, const void * src);

/* ---- 图片资源描述（9.x） ---- */
typedef enum {
    LV_COLOR_FORMAT_UNKNOWN = 0x00,
    LV_COLOR_FORMAT_RGB565  = 0x12,
    LV_COLOR_FORMAT_RGB888  = 0x0F
} lv_color_format_t;

typedef struct {
    uint32_t magic : 8;
    uint32_t cf    : 8;
    uint32_t flags : 16;
    uint32_t w     : 16;
    uint32_t h     : 16;
    uint32_t stride : 16;
    uint32_t reserved_2 : 16;
} lv_image_header_t;

typedef struct {
    lv_image_header_t header;
    uint32_t data_size;
    const uint8_t * data;
} lv_image_dsc_t;

#define LV_IMAGE_HEADER_MAGIC 0x19

/* ---- 事件 ---- */
lv_obj_t * lv_event_get_target_obj(lv_event_t * e);

/* ---- 字体（真实工程里由 LV_FONT_MONTSERRAT_xx 决定是否存在） ---- */
extern const lv_font_t lv_font_montserrat_14;
extern const lv_font_t lv_font_montserrat_16;
extern const lv_font_t lv_font_montserrat_20;
extern const lv_font_t lv_font_montserrat_24;
extern const lv_font_t lv_font_montserrat_28;
/* 项目自带中文字体：由 sim/font.js 按文档实际用到的字符生成 */
extern const lv_font_t ui_font_cjk14;
extern const lv_font_t ui_font_cjk16;

/* =================================================================
   全量控件声明（LVGL 9.5，签名逐个对照 release/v9.5 的头文件）
   ================================================================= */

typedef struct { int32_t x; int32_t y; } lv_point_precise_t;
typedef struct _lv_span_t lv_span_t;
typedef struct _lv_chart_series_t lv_chart_series_t;

typedef enum {
    LV_DIR_NONE  = 0x00,
    LV_DIR_LEFT  = (1 << 0),
    LV_DIR_RIGHT = (1 << 1),
    LV_DIR_TOP   = (1 << 2),
    LV_DIR_BOTTOM = (1 << 3),
    LV_DIR_HOR   = LV_DIR_LEFT | LV_DIR_RIGHT,
    LV_DIR_VER   = LV_DIR_TOP | LV_DIR_BOTTOM,
    LV_DIR_ALL   = LV_DIR_HOR | LV_DIR_VER
} lv_dir_t;

typedef enum {
    LV_ROLLER_MODE_NORMAL,
    LV_ROLLER_MODE_INFINITE
} lv_roller_mode_t;

typedef enum {
    LV_KEYBOARD_MODE_TEXT_LOWER,
    LV_KEYBOARD_MODE_TEXT_UPPER,
    LV_KEYBOARD_MODE_SPECIAL,
    LV_KEYBOARD_MODE_NUMBER,
    LV_KEYBOARD_MODE_USER_1
} lv_keyboard_mode_t;

typedef enum {
    LV_SCALE_MODE_HORIZONTAL_TOP = 0x00U,
    LV_SCALE_MODE_HORIZONTAL_BOTTOM = 0x01U,
    LV_SCALE_MODE_VERTICAL_LEFT = 0x02U,
    LV_SCALE_MODE_VERTICAL_RIGHT = 0x04U,
    LV_SCALE_MODE_ROUND_INNER = 0x08U,
    LV_SCALE_MODE_ROUND_OUTER = 0x10U
} lv_scale_mode_t;

typedef enum {
    LV_SPAN_MODE_FIXED,
    LV_SPAN_MODE_EXPAND,
    LV_SPAN_MODE_BREAK
} lv_span_mode_t;

typedef enum {
    LV_SPAN_OVERFLOW_CLIP,
    LV_SPAN_OVERFLOW_ELLIPSIS
} lv_span_overflow_t;

typedef enum {
    LV_CHART_TYPE_NONE,
    LV_CHART_TYPE_LINE,
    LV_CHART_TYPE_BAR,
    LV_CHART_TYPE_SCATTER
} lv_chart_type_t;

typedef enum {
    LV_CHART_AXIS_PRIMARY_Y,
    LV_CHART_AXIS_SECONDARY_Y,
    LV_CHART_AXIS_PRIMARY_X,
    LV_CHART_AXIS_SECONDARY_X
} lv_chart_axis_t;

typedef enum {
    LV_ARCLABEL_DIR_CLOCKWISE = 0,
    LV_ARCLABEL_DIR_COUNTER_CLOCKWISE = 1
} lv_arclabel_dir_t;

typedef enum {
    LV_IMAGEBUTTON_STATE_RELEASED,
    LV_IMAGEBUTTON_STATE_PRESSED,
    LV_IMAGEBUTTON_STATE_DISABLED,
    LV_IMAGEBUTTON_STATE_CHECKED_RELEASED,
    LV_IMAGEBUTTON_STATE_CHECKED_PRESSED,
    LV_IMAGEBUTTON_STATE_CHECKED_DISABLED
} lv_imagebutton_state_t;

/* ---- 基础 ---- */
void lv_obj_set_style_opa_sel(lv_obj_t * obj, lv_opa_t v, lv_style_selector_t s);
typedef enum {
    LV_LABEL_LONG_WRAP,
    LV_LABEL_LONG_DOT,
    LV_LABEL_LONG_SCROLL,
    LV_LABEL_LONG_SCROLL_CIRCULAR,
    LV_LABEL_LONG_CLIP
} lv_label_long_mode_t;
void lv_label_set_long_mode(lv_obj_t * obj, lv_label_long_mode_t mode);

lv_obj_t * lv_imagebutton_create(lv_obj_t * parent);
void lv_imagebutton_set_src(lv_obj_t * obj, lv_imagebutton_state_t state,
    const void * src_left, const void * src_mid, const void * src_right);
void lv_imagebutton_set_state(lv_obj_t * obj, lv_imagebutton_state_t state);

lv_obj_t * lv_line_create(lv_obj_t * parent);
void lv_line_set_points(lv_obj_t * obj, const lv_point_precise_t points[], uint32_t point_num);
void lv_line_set_y_invert(lv_obj_t * obj, bool en);

lv_obj_t * lv_led_create(lv_obj_t * parent);
void lv_led_set_color(lv_obj_t * led, lv_color_t color);
void lv_led_set_brightness(lv_obj_t * led, uint8_t bright);
void lv_led_on(lv_obj_t * led);
void lv_led_off(lv_obj_t * led);
void lv_led_toggle(lv_obj_t * led);

/* ---- 数值与输入 ---- */
lv_obj_t * lv_arclabel_create(lv_obj_t * parent);
void lv_arclabel_set_text(lv_obj_t * obj, const char * text);
void lv_arclabel_set_angle_start(lv_obj_t * obj, lv_value_precise_t start);
void lv_arclabel_set_angle_size(lv_obj_t * obj, lv_value_precise_t size);
void lv_arclabel_set_radius(lv_obj_t * obj, uint32_t radius);
void lv_arclabel_set_dir(lv_obj_t * obj, lv_arclabel_dir_t dir);

lv_obj_t * lv_spinbox_create(lv_obj_t * parent);
void lv_spinbox_set_value(lv_obj_t * obj, int32_t v);
void lv_spinbox_set_range(lv_obj_t * obj, int32_t min_value, int32_t max_value);
void lv_spinbox_set_digit_format(lv_obj_t * obj, uint32_t digit_count, uint32_t sep_pos);
void lv_spinbox_set_step(lv_obj_t * obj, uint32_t step);
void lv_spinbox_set_rollover(lv_obj_t * obj, bool rollover);

lv_obj_t * lv_spinner_create(lv_obj_t * parent);
void lv_spinner_set_anim_params(lv_obj_t * obj, uint32_t t, uint32_t angle);

lv_obj_t * lv_dropdown_create(lv_obj_t * parent);
void lv_dropdown_set_options(lv_obj_t * obj, const char * options);
void lv_dropdown_set_selected(lv_obj_t * obj, uint32_t sel_opt);
void lv_dropdown_set_dir(lv_obj_t * obj, lv_dir_t dir);
void lv_dropdown_set_symbol(lv_obj_t * obj, const void * symbol);

lv_obj_t * lv_roller_create(lv_obj_t * parent);
void lv_roller_set_options(lv_obj_t * obj, const char * options, lv_roller_mode_t mode);
void lv_roller_set_selected(lv_obj_t * obj, uint32_t sel_opt, lv_anim_enable_t anim);
void lv_roller_set_visible_row_count(lv_obj_t * obj, uint32_t row_cnt);

lv_obj_t * lv_textarea_create(lv_obj_t * parent);
void lv_textarea_set_text(lv_obj_t * obj, const char * txt);
void lv_textarea_set_placeholder_text(lv_obj_t * obj, const char * txt);
void lv_textarea_set_one_line(lv_obj_t * obj, bool en);
void lv_textarea_set_max_length(lv_obj_t * obj, uint32_t num);
void lv_textarea_set_password_mode(lv_obj_t * obj, bool en);

lv_obj_t * lv_keyboard_create(lv_obj_t * parent);
void lv_keyboard_set_textarea(lv_obj_t * kb, lv_obj_t * ta);
void lv_keyboard_set_mode(lv_obj_t * kb, lv_keyboard_mode_t mode);
void lv_keyboard_set_popovers(lv_obj_t * kb, bool en);

lv_obj_t * lv_scale_create(lv_obj_t * parent);
void lv_scale_set_mode(lv_obj_t * obj, lv_scale_mode_t mode);
void lv_scale_set_total_tick_count(lv_obj_t * obj, uint32_t total_tick_count);
void lv_scale_set_major_tick_every(lv_obj_t * obj, uint32_t major_tick_every);
void lv_scale_set_label_show(lv_obj_t * obj, bool show_label);
void lv_scale_set_range(lv_obj_t * obj, int32_t min, int32_t max);
void lv_scale_set_angle_range(lv_obj_t * obj, uint32_t angle_range);
void lv_scale_set_rotation(lv_obj_t * obj, int32_t rotation);

/* ---- 复杂控件 ---- */
lv_obj_t * lv_chart_create(lv_obj_t * parent);
void lv_chart_set_type(lv_obj_t * obj, lv_chart_type_t type);
void lv_chart_set_point_count(lv_obj_t * obj, uint32_t cnt);
void lv_chart_set_div_line_count(lv_obj_t * obj, uint32_t hdiv, uint32_t vdiv);
void lv_chart_set_axis_range(lv_obj_t * obj, lv_chart_axis_t axis, int32_t min, int32_t max);
lv_chart_series_t * lv_chart_add_series(lv_obj_t * obj, lv_color_t color, lv_chart_axis_t axis);
void lv_chart_set_series_values(lv_obj_t * obj, lv_chart_series_t * ser,
    const int32_t values[], size_t values_cnt);
void lv_chart_refresh(lv_obj_t * obj);

lv_obj_t * lv_table_create(lv_obj_t * parent);
void lv_table_set_cell_value(lv_obj_t * obj, uint32_t row, uint32_t col, const char * txt);
void lv_table_set_row_count(lv_obj_t * obj, uint32_t row_cnt);
void lv_table_set_column_count(lv_obj_t * obj, uint32_t col_cnt);
void lv_table_set_column_width(lv_obj_t * obj, uint32_t col_id, int32_t w);

lv_obj_t * lv_calendar_create(lv_obj_t * parent);
void lv_calendar_set_today_date(lv_obj_t * obj, uint32_t year, uint32_t month, uint32_t day);
void lv_calendar_set_month_shown(lv_obj_t * obj, uint32_t year, uint32_t month);
void lv_calendar_set_day_names(lv_obj_t * obj, const char ** day_names);
lv_obj_t * lv_calendar_header_arrow_create(lv_obj_t * parent);

lv_obj_t * lv_buttonmatrix_create(lv_obj_t * parent);
void lv_buttonmatrix_set_map(lv_obj_t * obj, const char * const map[]);
void lv_buttonmatrix_set_selected_button(lv_obj_t * obj, uint32_t btn_id);

lv_obj_t * lv_list_create(lv_obj_t * parent);
lv_obj_t * lv_list_add_text(lv_obj_t * list, const char * txt);
lv_obj_t * lv_list_add_button(lv_obj_t * list, const void * icon, const char * txt);

lv_obj_t * lv_msgbox_create(lv_obj_t * parent);
lv_obj_t * lv_msgbox_add_title(lv_obj_t * obj, const char * title);
lv_obj_t * lv_msgbox_add_text(lv_obj_t * obj, const char * text);
lv_obj_t * lv_msgbox_add_footer_button(lv_obj_t * obj, const char * text);
lv_obj_t * lv_msgbox_add_close_button(lv_obj_t * obj);
lv_obj_t * lv_msgbox_get_content(lv_obj_t * obj);
void lv_msgbox_close(lv_obj_t * mbox);

lv_obj_t * lv_spangroup_create(lv_obj_t * parent);
lv_span_t * lv_spangroup_add_span(lv_obj_t * obj);
void lv_span_set_text(lv_span_t * span, const char * text);
void lv_spangroup_set_mode(lv_obj_t * obj, lv_span_mode_t mode);
void lv_spangroup_set_overflow(lv_obj_t * obj, lv_span_overflow_t overflow);
void lv_spangroup_refresh(lv_obj_t * obj);

/* ---- 容器与导航 ---- */
lv_obj_t * lv_menu_create(lv_obj_t * parent);
lv_obj_t * lv_menu_page_create(lv_obj_t * menu, char const * const title);
lv_obj_t * lv_menu_cont_create(lv_obj_t * parent);
lv_obj_t * lv_menu_section_create(lv_obj_t * parent);
void lv_menu_set_page(lv_obj_t * obj, lv_obj_t * page);

lv_obj_t * lv_tabview_create(lv_obj_t * parent);
lv_obj_t * lv_tabview_add_tab(lv_obj_t * obj, const char * name);
void lv_tabview_set_active(lv_obj_t * obj, uint32_t idx, lv_anim_enable_t anim_en);
void lv_tabview_set_tab_bar_position(lv_obj_t * obj, lv_dir_t dir);
void lv_tabview_set_tab_bar_size(lv_obj_t * obj, int32_t size);

lv_obj_t * lv_tileview_create(lv_obj_t * parent);
lv_obj_t * lv_tileview_add_tile(lv_obj_t * tv, uint8_t col_id, uint8_t row_id, lv_dir_t dir);
void lv_tileview_set_tile_by_index(lv_obj_t * tv, uint32_t col_id, uint32_t row_id,
    lv_anim_enable_t anim_en);

lv_obj_t * lv_win_create(lv_obj_t * parent);
lv_obj_t * lv_win_add_title(lv_obj_t * win, const char * txt);
lv_obj_t * lv_win_get_content(lv_obj_t * win);

/* ---- 多媒体 ---- */
lv_obj_t * lv_gif_create(lv_obj_t * parent);
void lv_gif_set_src(lv_obj_t * obj, const void * src);

lv_obj_t * lv_animimg_create(lv_obj_t * parent);
void lv_animimg_set_src(lv_obj_t * obj, const void * dsc[], size_t num);
void lv_animimg_set_duration(lv_obj_t * obj, uint32_t duration);
void lv_animimg_set_repeat_count(lv_obj_t * obj, uint32_t count);
void lv_animimg_start(lv_obj_t * obj);

lv_obj_t * lv_canvas_create(lv_obj_t * parent);
void lv_canvas_set_buffer(lv_obj_t * obj, void * buf, int32_t w, int32_t h, lv_color_format_t cf);
void lv_canvas_fill_bg(lv_obj_t * obj, lv_color_t color, lv_opa_t opa);

lv_obj_t * lv_lottie_create(lv_obj_t * parent);
lv_obj_t * lv_3dtexture_create(lv_obj_t * parent);

/* 全部 128 个样式的 lv_obj_set_style_* / lv_style_set_* 声明，由 gen-props.js 生成 */
#include "lv_style_stub_gen.h"

#endif /* LVGL_STUB_H */
