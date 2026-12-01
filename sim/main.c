/**
 * main.c —— LVGL 9.5 运行器
 *
 * 这不是"再画一遍界面"，而是真的把 LVGL 跑起来：
 * 生成的 ui_*.c 照常编译进去，lv_timer_handler 照常跑，
 * 只是把 flush 的目标从屏幕换成内存。
 *
 * 两种模式：
 *   单帧   sim.exe out.bmp <宽> <高> [点击x 点击y]
 *          跑几十帧后存 BMP。给命令行和回归测试用。
 *   实时   sim.exe --live <宽> <高>
 *          进程常驻，把 LVGL 每次 flush 出来的脏矩形直接写到 stdout；
 *          从 UDP 收鼠标事件。浏览器把这根管子接上就是一个真控件。
 *
 * 实时模式存在的理由：单帧渲染点一下只能看到"某一刻的像素"，
 * 而 hover、按下、动画、滚动这些是**随时间**发生的东西，
 * 必须让 LVGL 一直活着才能看见。
 */
#include "lvgl.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>

/*
 * 鼠标事件走 stdin，不走网络。
 *
 * 试过 UDP：本机回环上发包不报错、进程收不到（Windows 防火墙对新进程的
 * 入站 UDP 默认是拦的，回环也不例外）。为一根 localhost 上的输入通道去
 * 跟防火墙搏斗不值得 —— 父进程本来就有我的 stdin。
 */
#ifdef _WIN32
#include <windows.h>
#include <process.h>
#include <io.h>
#include <fcntl.h>
#else
#include <pthread.h>
#include <unistd.h>
#endif

/* 由构建脚本按当前页面生成：主题 + 建屏 + 加载 */
extern void ui_sim_boot(void);

/*
 * 每像素字节数跟着 LV_COLOR_DEPTH 走。
 * 16(BGR565) 是真机主板最常见的配置，32(XRGB8888) 用来在桌面上看设计意图——
 * 深色 UI 上 565 的红蓝各只有 5 位，抗锯齿的中间调会被量化成明显的台阶，
 * 那看着就是"锯齿"。两种都要能出图，所以这里不留死数字。
 */
#define PXB ((LV_COLOR_DEPTH) / 8)

static int32_t SCR_W = 480;
static int32_t SCR_H = 320;
static uint8_t *g_fb = NULL;          /* 全屏帧缓冲（单帧出 BMP 用），PXB 字节/像素 */
static int g_live = 0;                /* 1 = 实时模式：flush 直接写 stdout */

static void put_u16le(uint8_t *p, uint16_t v) { p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); }

/*
 * 一帧脏矩形：'F' + x,y,w,h（各 u16 LE）+ w*h*4 字节 RGBA。
 *
 * 为什么是 RGBA 而不是 RGB565：浏览器 canvas 的 ImageData 就是 RGBA，
 * 在这儿转一次，前端就不用每个像素再算一遍。带宽翻倍，但省掉的是
 * 每帧几万次 JS 位运算 —— 换得值。
 */
static void emit_rect(int32_t x, int32_t y, int32_t w, int32_t h, const uint8_t *px)
{
    uint8_t head[10];
    head[0] = 'F';
    put_u16le(head + 1, (uint16_t)x);
    put_u16le(head + 3, (uint16_t)y);
    put_u16le(head + 5, (uint16_t)w);
    put_u16le(head + 7, (uint16_t)h);
    /* head[9] 留作对齐，不用 */

    /* 一次 write 整块：分块写会被前端当成半帧解析 */
    uint8_t *buf = (uint8_t *)malloc(9 + (size_t)w * h * 4);
    if (!buf) return;
    memcpy(buf, head, 9);
    uint8_t *dst = buf + 9;
#if LV_COLOR_DEPTH == 16
    const uint16_t *src = (const uint16_t *)px;
    for (int32_t i = 0; i < w * h; i++) {
        uint16_t c = src[i];
        uint8_t r = (uint8_t)((c >> 11) & 0x1F);
        uint8_t g = (uint8_t)((c >> 5) & 0x3F);
        uint8_t b = (uint8_t)(c & 0x1F);
        dst[i * 4 + 0] = (uint8_t)((r << 3) | (r >> 2));
        dst[i * 4 + 1] = (uint8_t)((g << 2) | (g >> 4));
        dst[i * 4 + 2] = (uint8_t)((b << 3) | (b >> 2));
        dst[i * 4 + 3] = 0xFF;
    }
#else
    /* LVGL 的 32 位像素在内存里是 B,G,R,X —— 和 ImageData 的 R,G,B,A 差一个序 */
    for (int32_t i = 0; i < w * h; i++) {
        dst[i * 4 + 0] = px[i * 4 + 2];
        dst[i * 4 + 1] = px[i * 4 + 1];
        dst[i * 4 + 2] = px[i * 4 + 0];
        dst[i * 4 + 3] = 0xFF;
    }
#endif
    fwrite(buf, 1, 9 + (size_t)w * h * 4, stdout);
    fflush(stdout);
    free(buf);
}

/* ---- 显示驱动：flush 出来的块既贴进帧缓冲，也在实时模式下推出去 ---- */
static void flush_cb(lv_display_t *disp, const lv_area_t *area, uint8_t *px)
{
    int32_t w = lv_area_get_width(area);
    int32_t h = lv_area_get_height(area);
    if (g_fb) {
        for (int32_t y = 0; y < h; y++) {
            memcpy(g_fb + ((size_t)(area->y1 + y) * SCR_W + area->x1) * PXB,
                   px + (size_t)y * w * PXB,
                   (size_t)w * PXB);
        }
    }
    if (g_live) emit_rect(area->x1, area->y1, w, h, px);
    lv_display_flush_ready(disp);
}

/* ---- 输入驱动 ----
 * 指针位置与按下状态由 UDP 报文更新（见 live 模式）。
 * 单帧模式只用它验证"按下态"，所以默认是抬起。
 */
static lv_point_t g_point;
static int g_pressed = 0;

static void indev_read_cb(lv_indev_t *indev, lv_indev_data_t *data)
{
    LV_UNUSED(indev);
    data->point = g_point;
    data->state = g_pressed ? LV_INDEV_STATE_PRESSED : LV_INDEV_STATE_RELEASED;
    if (getenv("SIM_TRACE_INPUT")) {
        static int last = -1;
        int now = g_pressed;
        if (now != last) { last = now; fprintf(stderr, "indev %s %d,%d\n", now ? "DOWN" : "UP", (int)g_point.x, (int)g_point.y); }
    }
}

/* ---- 写 24 位 BMP（零依赖，浏览器 <img> 直接能显示）---- */
static void put_u32(uint8_t *p, uint32_t v) { p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); p[2] = (uint8_t)(v >> 16); p[3] = (uint8_t)(v >> 24); }

static int write_bmp(const char *path, const uint8_t *fb, int32_t w, int32_t h)
{
    int32_t row = ((w * 3 + 3) / 4) * 4;          /* 每行补到 4 字节 */
    uint32_t dataSize = (uint32_t)(row * h);
    uint8_t head[54];
    memset(head, 0, sizeof(head));
    head[0] = 'B'; head[1] = 'M';
    put_u32(head + 2, 54 + dataSize);
    put_u32(head + 10, 54);
    put_u32(head + 14, 40);
    put_u32(head + 18, (uint32_t)w);
    put_u32(head + 22, (uint32_t)h);              /* 正数 = 自下而上 */
    put_u16le(head + 26, 1);
    put_u16le(head + 28, 24);
    put_u32(head + 34, dataSize);

    FILE *f = fopen(path, "wb");
    if (!f) return 0;
    fwrite(head, 1, sizeof(head), f);

    uint8_t *line = (uint8_t *)calloc(1, (size_t)row);
    if (!line) { fclose(f); return 0; }
    for (int32_t y = h - 1; y >= 0; y--) {
        for (int32_t x = 0; x < w; x++) {
#if LV_COLOR_DEPTH == 16
            const uint16_t *p16 = (const uint16_t *)fb;
            uint16_t c = p16[(size_t)y * w + x];
            /* 565 → 888：位扩展用复制高位，避免暗部发白 */
            uint8_t r = (uint8_t)((c >> 11) & 0x1F);
            uint8_t g = (uint8_t)((c >> 5) & 0x3F);
            uint8_t b = (uint8_t)(c & 0x1F);
            line[x * 3 + 0] = (uint8_t)((b << 3) | (b >> 2));
            line[x * 3 + 1] = (uint8_t)((g << 2) | (g >> 4));
            line[x * 3 + 2] = (uint8_t)((r << 3) | (r >> 2));
#else
            const uint8_t *p32 = fb + ((size_t)y * w + x) * 4;   /* B,G,R,X */
            line[x * 3 + 0] = p32[0];
            line[x * 3 + 1] = p32[1];
            line[x * 3 + 2] = p32[2];
#endif
        }
        fwrite(line, 1, (size_t)row, f);
    }
    free(line);
    fclose(f);
    return 1;
}

/* ---- 建屏：两种模式共用 ---- */
static uint8_t *g_drawbuf = NULL;

static int sim_init(int32_t w, int32_t h)
{
    SCR_W = w;
    SCR_H = h;
    lv_init();

    /* PARTIAL 模式：只要一条带子的缓冲。960 宽 16bpp，40 行 = 76KB；32bpp 翻倍 */
    size_t bufsz = (size_t)w * 40 * PXB;
    g_drawbuf = (uint8_t *)malloc(bufsz);
    if (!g_drawbuf) { fprintf(stderr, "oom\n"); return 0; }

    lv_display_t *disp = lv_display_create(w, h);
    lv_display_set_buffers(disp, g_drawbuf, NULL, bufsz, LV_DISPLAY_RENDER_MODE_PARTIAL);
    lv_display_set_flush_cb(disp, flush_cb);
    lv_display_set_default(disp);

    lv_indev_t *indev = lv_indev_create();
    lv_indev_set_type(indev, LV_INDEV_TYPE_POINTER);
    lv_indev_set_read_cb(indev, indev_read_cb);

    /* 生成代码：建主题、建屏、加载 */
    ui_sim_boot();
    return 1;
}

static uint32_t now_ms(void)
{
#ifdef _WIN32
    return (uint32_t)GetTickCount();
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint32_t)(ts.tv_sec * 1000 + ts.tv_nsec / 1000000);
#endif
}

static void sleep_ms(int ms)
{
#ifdef _WIN32
    Sleep((DWORD)ms);
#else
    usleep((useconds_t)ms * 1000);
#endif
}

/* ---- stdin 读取线程 ----
 * 主循环不能阻塞在 fgets 上（那样画面就停了），所以开一个线程专门收行，
 * 塞进环形缓冲；主循环每帧取空。命令很短："M x y" / "D x y" / "U x y"。
 */
#define IN_QUEUE 32
static char g_inq[IN_QUEUE][32];
static int g_in_head = 0, g_in_tail = 0;

#ifdef _WIN32
static CRITICAL_SECTION g_cs;
static DWORD WINAPI stdin_thread(LPVOID arg)
{
    char line[64];
    LV_UNUSED(arg);
    while (fgets(line, sizeof(line), stdin)) {
        EnterCriticalSection(&g_cs);
        int next = (g_in_head + 1) % IN_QUEUE;
        if (next != g_in_tail) {
            strncpy(g_inq[g_in_head], line, 31);
            g_inq[g_in_head][31] = 0;
            g_in_head = next;
        }
        LeaveCriticalSection(&g_cs);
    }
    return 0;
}
static void start_reader(void)
{
    InitializeCriticalSection(&g_cs);
    CreateThread(NULL, 0, stdin_thread, NULL, 0, NULL);
}
static void lock_in(void) { EnterCriticalSection(&g_cs); }
static void unlock_in(void) { LeaveCriticalSection(&g_cs); }
#else
static pthread_mutex_t g_mx = PTHREAD_MUTEX_INITIALIZER;
static void *stdin_thread(void *arg)
{
    char line[64];
    (void)arg;
    while (fgets(line, sizeof(line), stdin)) {
        pthread_mutex_lock(&g_mx);
        int next = (g_in_head + 1) % IN_QUEUE;
        if (next != g_in_tail) {
            strncpy(g_inq[g_in_head], line, 31);
            g_inq[g_in_head][31] = 0;
            g_in_head = next;
        }
        pthread_mutex_unlock(&g_mx);
    }
    return NULL;
}
static void start_reader(void)
{
    pthread_t th;
    pthread_create(&th, NULL, stdin_thread, NULL);
    pthread_detach(th);
}
static void lock_in(void) { pthread_mutex_lock(&g_mx); }
static void unlock_in(void) { pthread_mutex_unlock(&g_mx); }
#endif

/* 取一行出来；没有就返回 0 */
static int take_input(char *out, int cap)
{
    int got = 0;
    lock_in();
    if (g_in_tail != g_in_head) {
        strncpy(out, g_inq[g_in_tail], (size_t)cap - 1);
        out[cap - 1] = 0;
        g_in_tail = (g_in_tail + 1) % IN_QUEUE;
        got = 1;
    }
    unlock_in();
    return got;
}

/*
 * 实时模式：进程常驻，stdout 是帧流，stdin 是鼠标。
 *
 * 头 8 字节：'LVGL' + w + h（各 u16 LE）。父进程读完头就开始收帧，
 * 之后流里只有 'F' 开头的脏矩形，解析器不用处理前导。
 */
static int live_main(int32_t w, int32_t h)
{
#ifdef _WIN32
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    uint8_t head[8];
    head[0] = 'L'; head[1] = 'V'; head[2] = 'G'; head[3] = 'L';
    put_u16le(head + 4, (uint16_t)w);
    put_u16le(head + 6, (uint16_t)h);
    fwrite(head, 1, sizeof(head), stdout);
    fflush(stdout);

    g_live = 1;
    if (!sim_init(w, h)) return 3;
    start_reader();

    uint32_t last = now_ms();
    for (;;) {
        /* 1. 收鼠标事件（一次取空，一帧内连按也按顺序处理） */
        char line[32];
        while (take_input(line, sizeof(line))) {
            if (getenv("SIM_TRACE_INPUT")) fprintf(stderr, "in %s", line);
            int x = 0, y = 0;
            char kind = line[0];
            if (sscanf(line + 1, "%d %d", &x, &y) == 2 &&
                (kind == 'M' || kind == 'D' || kind == 'U')) {
                g_point.x = (lv_coord_t)x;
                g_point.y = (lv_coord_t)y;
                if (kind == 'D') g_pressed = 1;
                else if (kind == 'U') g_pressed = 0;
            }
        }

        /* 2. 走一帧。tick 用真实流逝时间，动画速度才和板子一致 */
        uint32_t t = now_ms();
        uint32_t dt = t - last;
        last = t;
        if (dt > 100) dt = 100;          /* 进程被挂起过，别一次跳太远 */
        lv_tick_inc(dt ? dt : 1);
        lv_timer_handler();

        sleep_ms(8);
    }
}

int main(int argc, char **argv)
{
    if (argc >= 2 && strcmp(argv[1], "--live") == 0) {
        if (argc < 4) {
            fprintf(stderr, "usage: %s --live <w> <h>\n", argv[0]);
            return 2;
        }
        return live_main(atoi(argv[2]), atoi(argv[3]));
    }

    if (argc < 4) {
        fprintf(stderr, "usage: %s out.bmp <w> <h> [clickX clickY]  |  %s --live <w> <h>\n",
                argv[0], argv[0]);
        return 2;
    }
    const char *out = argv[1];
    int do_click = (argc >= 6);
    if (do_click) {
        g_point.x = (lv_coord_t)atoi(argv[4]);
        g_point.y = (lv_coord_t)atoi(argv[5]);
    }

    SCR_W = atoi(argv[2]);
    SCR_H = atoi(argv[3]);

    g_fb = (uint8_t *)calloc((size_t)SCR_W * SCR_H, PXB);
    if (!g_fb) { fprintf(stderr, "oom\n"); return 3; }

    if (!sim_init(SCR_W, SCR_H)) return 3;

    /*
     * 跑帧。第一次 timer_handler 之后布局才成立，样式转场、滚动条淡出
     * 还要几帧，所以给足 30 帧再截图——只跑 1 帧会拍到半成品。
     */
    for (int i = 0; i < 30; i++) {
        lv_tick_inc(16);
        lv_timer_handler();
    }

    if (do_click) {
        /* 按下 3 帧再抬起 3 帧：LVGL 的按下态要跨帧才认 */
        g_pressed = 1;
        for (int i = 0; i < 3; i++) { lv_tick_inc(16); lv_timer_handler(); }
        g_pressed = 0;
        for (int i = 0; i < 6; i++) { lv_tick_inc(16); lv_timer_handler(); }
    }

    if (!write_bmp(out, g_fb, SCR_W, SCR_H)) {
        fprintf(stderr, "write %s failed\n", out);
        return 4;
    }

    printf("ok %dx%d %s\n", (int)SCR_W, (int)SCR_H, out);
    free(g_fb);
    return 0;
}
